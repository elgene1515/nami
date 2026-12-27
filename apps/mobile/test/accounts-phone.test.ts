// Stage 4 part B on the phone: the phone's API client signs up, confirms,
// signs in with the password or the PIN (lock after 5 wrong PINs, unlocked by
// a password sign-in), edits details and resets the password, against the
// real API in-process (in-memory PGlite, no port, codes kept in memory). A
// token from a confirmed sign-up then syncs like before.
import { registerValues, todayLocal } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { setState } from '../src/db/state';
import { createLocal } from '../src/repo/outbox';
import { ApiError, PhoneApi } from '../src/sync/api';
import { SyncEngine } from '../src/sync/engine';
import { inProcessFetch, now } from './phone';
import { openTestDb } from './sqlite-node';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

const URL_ = 'http://192.168.1.20:8787';
let n = 0;
function phoneApi(token: () => string | null = () => null) {
  return new PhoneApi({ baseUrl: URL_, token, fetch: inProcessFetch(server) });
}

function values(email: string, username = '') {
  const r = registerValues(
    {
      email,
      username,
      password: 'Phone1234',
      confirm: 'Phone1234',
      first_name: 'Ben',
      middle_name: '',
      last_name: 'Santos',
      suffix: 'Jr.',
      birth_date: '1990-02-28',
      mobile_number: '+63 917 555 0199',
      address: '',
    },
    todayLocal(),
  );
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.values;
}

async function signedUp(username = '') {
  const email = `ben${++n}@nami.local`;
  const api = phoneApi();
  await api.register(values(email, username));
  const signed = await api.verifyEmail(email, server.mail.codeFor(email), 'Phone1234');
  return { email, signed };
}

describe('accounts from the phone', () => {
  it('sign up, confirm, then sync with the new token', async () => {
    const { email, signed } = await signedUp();
    expect(signed.user).toMatchObject({ email, display_name: 'Ben Santos Jr.', suffix: 'Jr.', has_pin: false, pin_locked: false });

    const db = await openTestDb();
    setState(db, 'user_id', signed.user.id);
    const api = phoneApi(() => signed.access_token);
    createLocal(db, 'wallets', signed.user.id, { id: crypto.randomUUID(), name: 'GCash', kind: 'ewallet', opening_balance_minor: 0, account_number: '09175550199', color: null }, now());
    const engine = new SyncEngine({ db, api, platform: 'android', now: () => new Date(), random: () => 0.5 });
    await engine.sync({ force: true });
    expect(engine.status.problem).toBeNull();
    const web = await server.app.request('/api/wallets', { headers: { Authorization: `Bearer ${signed.access_token}` } });
    const wallets = (await web.json()) as { wallets: Array<{ name: string; account_number: string | null }> };
    expect(wallets.wallets.map((w) => [w.name, w.account_number])).toEqual([['GCash', '09175550199']]);
  });

  it('a 400 brings the field details along, so the form can mark the fields', async () => {
    const e = await phoneApi()
      .register({ ...values(`bad${++n}@nami.local`), first_name: '' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(400);
    expect((e as ApiError).details.some((d) => d.startsWith('first_name: '))).toBe(true);
  });

  it('PIN: sign in with the username and the PIN; 5 wrong PINs lock it until a password sign-in', async () => {
    const { email, signed } = await signedUp(`ben.s${n + 1}`);
    const username = signed.user.username!;
    const me = phoneApi(() => signed.access_token);
    expect((await me.setPin('Phone1234', '730914')).user.has_pin).toBe(true);

    const api = phoneApi();
    expect((await api.login(username, { pin: '730914' })).user.email).toBe(email);
    for (let i = 0; i < 4; i++) await expect(api.login(username, { pin: '111222' })).rejects.toMatchObject({ status: 401 });
    await expect(api.login(username, { pin: '111222' })).rejects.toMatchObject({ status: 429, code: 'pin_locked' });
    await expect(api.login(username, { pin: '730914' })).rejects.toMatchObject({ code: 'pin_locked' });

    const byPassword = await api.login(email, { password: 'Phone1234' });
    expect(byPassword.user).toMatchObject({ has_pin: true, pin_locked: false });
    expect((await api.login(username, { pin: '730914' })).user.email).toBe(email);
  });

  it('details: saved through the phone client and read back', async () => {
    const { signed } = await signedUp();
    const me = phoneApi(() => signed.access_token);
    const out = await me.updateProfile({
      username: null,
      first_name: 'Benjamin',
      middle_name: 'Cruz',
      last_name: 'Santos',
      suffix: null,
      birth_date: '1990-02-28',
      mobile_number: null,
      address: 'Quezon City',
    });
    expect(out.user).toMatchObject({ display_name: 'Benjamin Santos', middle_name: 'Cruz', mobile_number: null, address: 'Quezon City' });
    expect((await me.me()).user.address).toBe('Quezon City');
  });

  it('forgot password on the phone signs the other devices out', async () => {
    const { email, signed } = await signedUp();
    const old = phoneApi(() => signed.access_token);
    const api = phoneApi();
    await api.forgotPassword(email);
    const fresh = await api.resetPassword(email, server.mail.codeFor(email), 'Fresh2026x');
    expect(fresh.pin_removed).toBe(false);
    await expect(old.me()).rejects.toMatchObject({ status: 401 });
    expect((await phoneApi(() => fresh.access_token).me()).user.email).toBe(email);
    await expect(api.login(email, { password: 'Phone1234' })).rejects.toMatchObject({ status: 401 });
  });

  it('garp-stage4 S2: a reset on the phone removes the PIN and says so', async () => {
    const { email, signed } = await signedUp();
    await phoneApi(() => signed.access_token).setPin('Phone1234', '482915');
    expect((await phoneApi().login(email, { pin: '482915' })).user.has_pin).toBe(true);
    server.clock.advance(1.1);
    await phoneApi().forgotPassword(email);
    const done = await phoneApi().resetPassword(email, server.mail.codeFor(email), 'Fresh2026x');
    expect([done.pin_removed, done.user.has_pin]).toEqual([true, false]);
    await expect(phoneApi().login(email, { pin: '482915' })).rejects.toMatchObject({ status: 401, code: 'bad_credentials' });
  });
});
