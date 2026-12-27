// Stage 4 part B on the web: the page's client signs up, confirms, signs in
// with a password or PIN, resets a password and edits details against the
// real API, in-process (app.request) on an in-memory PGlite. No port, no
// disk, no email (the test mailer keeps the codes in memory).
import { registerValues, todayLocal } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { ApiRequestError, NamiApi } from '../src/api/client';
import { SessionStore, memoryStore } from '../src/api/session';
import { createMutation } from '../src/lib/mutations';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
function browser() {
  const store = memoryStore();
  const session = new SessionStore(store);
  let signedOut = 0;
  const api = new NamiApi({
    baseUrl: 'http://127.0.0.1:8787',
    session,
    fetch: (url, init) => Promise.resolve(server.app.request(url, init)),
    onSignedOut: () => void signedOut++,
  });
  return { api, session, store, signedOut: () => signedOut };
}

function form(email: string) {
  const r = registerValues(
    {
      email,
      username: '',
      password: 'Secret1234',
      confirm: 'Secret1234',
      first_name: 'Ana',
      middle_name: '',
      last_name: 'Reyes',
      suffix: '',
      birth_date: '1995-08-01',
      mobile_number: '',
      address: '',
    },
    todayLocal(),
  );
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.values;
}

describe('accounts from the web page', () => {
  it('sign up, confirm with the code, then save like before', async () => {
    const b = browser();
    const email = `ana${++n}@nami.local`;
    const sent = await b.api.register(form(email));
    expect(sent).toEqual({ ok: true, email, delivery: 'outbox' });
    expect(b.session.load()).toBeNull(); // not signed in before the code

    await expect(b.api.login(email, { password: 'Secret1234' })).rejects.toMatchObject({ status: 403, code: 'not_verified' });
    const s = await b.api.verifyEmail(email, server.mail.codeFor(email), 'Secret1234');
    expect(s.user).toMatchObject({ email, display_name: 'Ana Reyes', has_pin: false });
    expect(s.datasetId).toBe(server.datasetId);
    expect(b.session.load()?.user.display_name).toBe('Ana Reyes');

    const built = createMutation('wallets', s.user.id, { name: 'Cash', kind: 'cash', opening_balance_minor: 1000, account_number: null, color: null });
    if (!built.ok) throw new Error('mutation');
    const results = await b.api.push([built.mutation]);
    expect(results[0]?.status).toBe('applied');
    expect((await b.api.wallets()).map((w) => w.name)).toEqual(['Cash']);
  });

  it('PIN: set with the password, sign in with it; a wrong password does not sign the page out', async () => {
    const b = browser();
    const email = `pin${++n}@nami.local`;
    await b.api.register(form(email));
    await b.api.verifyEmail(email, server.mail.codeFor(email), 'Secret1234');

    await expect(b.api.setPin('Wrong12345', '482915')).rejects.toMatchObject({ status: 403, code: 'bad_credentials' });
    expect(b.session.load()).not.toBeNull();
    expect(b.signedOut()).toBe(0);

    const user = await b.api.setPin('Secret1234', '482915');
    expect(user.has_pin).toBe(true);
    expect(b.session.load()?.user.has_pin).toBe(true);

    const other = browser();
    const s = await other.api.login(email, { pin: '482915' });
    expect(s.user.email).toBe(email);
    const e = await other.api.login(email, { pin: '000111' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiRequestError);
    expect((e as ApiRequestError).message).toMatch(/tries left/);

    const removed = await b.api.removePin('Secret1234');
    expect(removed.has_pin).toBe(false);
  });

  it('details: saved, and the stored user (the name in the menu) follows', async () => {
    const b = browser();
    const email = `det${++n}@nami.local`;
    await b.api.register(form(email));
    await b.api.verifyEmail(email, server.mail.codeFor(email), 'Secret1234');
    const user = await b.api.updateProfile({
      username: `ana.r${n}`,
      first_name: 'Ana',
      middle_name: 'Lopez',
      last_name: 'Reyes',
      suffix: null,
      birth_date: '1995-08-01',
      mobile_number: '0917 555 0101',
      address: null,
    });
    expect(user).toMatchObject({ username: `ana.r${n}`, middle_name: 'Lopez', display_name: 'Ana Reyes' });
    expect(b.session.load()?.user.username).toBe(`ana.r${n}`);
    expect((await b.api.me()).user.mobile_number).toBe('0917 555 0101');
  });

  it('forgot password: the reset signs this page in and the old sign-in elsewhere out', async () => {
    const first = browser();
    const email = `rst${++n}@nami.local`;
    await first.api.register(form(email));
    await first.api.verifyEmail(email, server.mail.codeFor(email), 'Secret1234');

    const second = browser();
    const sent = await second.api.forgotPassword(email);
    expect(sent.delivery).toBe('outbox');
    const s = await second.api.resetPassword(email, server.mail.codeFor(email), 'NewSecret2026');
    expect(s.session.user.email).toBe(email);
    expect(s.pinRemoved).toBe(false);

    // The first page's token no longer works: it is signed out, its data stays on the server.
    await expect(first.api.wallets()).rejects.toMatchObject({ status: 401 });
    expect(first.signedOut()).toBe(1);
    expect(first.session.load()).toBeNull();
    expect((await second.api.wallets()).length).toBe(0);
  });

  it('garp-stage4 S2: a reset removes the PIN, and the page is told so (it then offers a new one)', async () => {
    const page = browser();
    const email = `rpin${++n}@nami.local`;
    await page.api.register(form(email));
    await page.api.verifyEmail(email, server.mail.codeFor(email), 'Secret1234');
    expect((await page.api.setPin('Secret1234', '482915')).has_pin).toBe(true);

    server.clock.advance(1.1);
    await page.api.forgotPassword(email);
    const done = await page.api.resetPassword(email, server.mail.codeFor(email), 'NewSecret2026');
    expect(done.pinRemoved).toBe(true);
    expect(done.session.user.has_pin).toBe(false);
    await expect(browser().api.login(email, { pin: '482915' })).rejects.toMatchObject({ status: 401, code: 'bad_credentials' });
    // A new PIN works again.
    await page.api.setPin('NewSecret2026', '730264');
    expect((await browser().api.login(email, { pin: '730264' })).user.email).toBe(email);
  });

  it('sign-in errors that are not about the session never sign anything out', async () => {
    const b = browser();
    await expect(b.api.login('nobody@nami.local', { password: 'Secret1234' })).rejects.toMatchObject({ status: 401, code: 'bad_credentials' });
    await expect(b.api.verifyEmail('nobody@nami.local', '123456', 'Secret1234')).rejects.toMatchObject({ code: 'code_expired' });
    expect(b.signedOut()).toBe(0);
  });
});
