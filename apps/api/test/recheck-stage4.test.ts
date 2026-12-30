// Garp's stage 4 re-check (docs/reviews/garp-stage4.md, "Re-check and polish
// review"), RS1: someone who signed up first with your email could fill its
// code window and block your sign-up for a day. Now the PC that runs the API
// has a window twice as large: other devices stop at their own limit, so the
// PC always keeps a share of its own. Every try counts for every device, and
// the count never starts over. In-memory PGlite and an in-memory mailer only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Context } from 'hono';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fromThisPc } from '../src/auth/limit';
import { call, nextEmail, startTestServer, type TestServer } from './helpers';

let s: TestServer;
// The tests have no socket: this header stands for "the request comes from the PC".
beforeAll(async () => {
  s = await startTestServer({ isThisPc: (c) => c.req.header('x-test-from') === 'pc' });
});
afterAll(async () => {
  await s.close();
});

const PC = { 'x-test-from': 'pc' };
const OWNER = 'Secret1234';
const OTHER = 'Intruder987';
const NEW_PASSWORD = 'NewSecret55';
const details = (email: string, password: string) => ({ email, password, first_name: 'Rosa', last_name: 'Reyes', birth_date: '1992-03-04' });
const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');

/**
 * 20 wrong codes for `email`, the most a day allows on another device: 4
 * codes of 5 tries, the second pair an hour later (the hour allows 10).
 * `next` asks for a code, `guess` tries a wrong one.
 */
async function fillTheDay(srv: TestServer, email: string, next: () => Promise<number>, guess: (code: string) => Promise<string>) {
  for (let round = 0; round < 4; round++) {
    if (round > 0) srv.clock.advance(round === 2 ? 76 : 1.1);
    expect(await next()).toBeLessThan(300);
    const code = srv.mail.codeFor(email);
    for (let i = 0; i < 5; i++) expect(await guess(wrongOf(code))).toBe('code_wrong');
  }
  srv.clock.advance(1.1);
}

/**
 * Someone else signs up first with `email`, with their own password, and
 * fills its sign-up window from another device. Returns the answer to the
 * last wrong try (the one that filled the day).
 */
async function squat(srv: TestServer, email: string): Promise<string> {
  let first = true;
  let last = '';
  await fillTheDay(
    srv,
    email,
    async () => {
      const r = await call(srv, 'POST', first ? '/auth/register' : '/auth/resend', { body: first ? details(email, OTHER) : { email } });
      first = false;
      return r.status;
    },
    async (code) => {
      const r = await call(srv, 'POST', '/auth/verify', { body: { email, code, password: OTHER } });
      last = r.body.message;
      return r.body.error;
    },
  );
  return last;
}

/** Fills the reset window of `email`, from another device or (with `headers`) from the PC. */
async function fillResets(srv: TestServer, email: string, headers?: Record<string, string>) {
  await fillTheDay(
    srv,
    email,
    async () => (await call(srv, 'POST', '/auth/forgot', { body: { email }, headers })).status,
    async (code) => (await call(srv, 'POST', '/auth/reset', { body: { email, code, password: NEW_PASSWORD }, headers })).body.error,
  );
}

async function signedUpOnPc(email: string) {
  expect((await call(s, 'POST', '/auth/register', { body: details(email, OWNER), headers: PC })).status).toBe(201);
  expect((await call(s, 'POST', '/auth/verify', { body: { email, code: s.mail.codeFor(email), password: OWNER }, headers: PC })).status).toBe(200);
}

describe('RS1: someone else filling the code window never blocks the owner on the PC', () => {
  it('sign-up: other devices are refused with a hint, the PC signs up and confirms, the count does not start over', async () => {
    const email = nextEmail('rs1');
    // Already the try that fills the window says where it still works.
    expect(await squat(s, email)).toMatch(
      /last try for now: too many wrong codes for this email\. Wait a day, then ask for a new code\. Or, on the PC that runs the API .* you can enter your code now, or sign up again\.$/,
    );

    // The owner on another device: refused for the day, and told where it works.
    const elsewhere = await call(s, 'POST', '/auth/register', { body: details(email, OWNER) });
    expect([elsewhere.status, elsewhere.body.error]).toEqual([429, 'too_many']);
    expect(elsewhere.body.message).toMatch(/last day\. Wait a day.*someone else did: on the PC that runs the API .* you can sign up now\./);

    // The owner on the PC: the sign-up goes through.
    expect((await call(s, 'POST', '/auth/register', { body: details(email, OWNER), headers: PC })).status).toBe(201);
    const ownersCode = s.mail.codeFor(email);

    // The count did not start over: the other device gets no new code and no try.
    s.clock.advance(1.1);
    const resend = await call(s, 'POST', '/auth/resend', { body: { email } });
    expect([resend.status, resend.body.error]).toEqual([429, 'too_many']);
    const theirs = await call(s, 'POST', '/auth/verify', { body: { email, code: ownersCode, password: OTHER } });
    expect([theirs.status, theirs.body.error]).toEqual([429, 'too_many']);
    // From another device even the owner's right code waits, and the answer points to the PC.
    const ownerElsewhere = await call(s, 'POST', '/auth/verify', { body: { email, code: ownersCode, password: OWNER } });
    expect([ownerElsewhere.status, ownerElsewhere.body.error]).toEqual([429, 'too_many']);
    expect(ownerElsewhere.body.message).toMatch(/someone else did: on the PC that runs the API .* you can enter your code now, or sign up again\.$/);
    // On the PC the other password no longer confirms anything, even with the right code; the owner's does.
    const otherOnPc = await call(s, 'POST', '/auth/verify', { body: { email, code: ownersCode, password: OTHER }, headers: PC });
    expect([otherOnPc.status, otherOnPc.body.error]).toEqual([401, 'bad_credentials']);
    const done = await call(s, 'POST', '/auth/verify', { body: { email, code: ownersCode, password: OWNER }, headers: PC });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.user.email).toBe(email);
  });

  it('reset: other devices are refused with a hint; on the PC the reset works, and each code still has its 5 tries', async () => {
    const email = nextEmail('rs1r');
    await signedUpOnPc(email);
    // Anyone who knows the email fills its reset window from another device.
    await fillResets(s, email);
    const elsewhere = await call(s, 'POST', '/auth/forgot', { body: { email } });
    expect([elsewhere.status, elsewhere.body.error]).toEqual([429, 'too_many']);
    expect(elsewhere.body.message).toMatch(/password and PIN still sign in as before, and on the PC that runs the API .* you can reset it now\./);

    // On the PC: a new code; a wrong try counts down the code's own tries.
    expect((await call(s, 'POST', '/auth/forgot', { body: { email }, headers: PC })).status).toBe(200);
    const code = s.mail.codeFor(email);
    const wrong = await call(s, 'POST', '/auth/reset', { body: { email, code: wrongOf(code), password: NEW_PASSWORD }, headers: PC });
    expect([wrong.status, wrong.body.message]).toEqual([400, 'The code is wrong. 4 tries left.']);
    const ok = await call(s, 'POST', '/auth/reset', { body: { email, code, password: NEW_PASSWORD }, headers: PC });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await call(s, 'POST', '/auth/login', { body: { identifier: email, password: NEW_PASSWORD } })).status).toBe(200);
  });

  it('without the code nobody reaches the sign-up password, so nobody can lock the confirmation', async () => {
    const email = nextEmail('rs1lock');
    expect((await call(s, 'POST', '/auth/register', { body: details(email, OWNER), headers: PC })).status).toBe(201);
    // Someone on another device sends wrong passwords with guessed codes: each is a wrong code, never a wrong password.
    for (let i = 0; i < 5; i++) {
      const r = await call(s, 'POST', '/auth/verify', { body: { email, code: wrongOf(s.mail.codeFor(email)), password: `Guess${i}word99` } });
      expect(r.body.error).toBe('code_wrong');
    }
    // That used up the code's 5 tries, but locked nothing: a new code on the PC confirms the sign-up.
    s.clock.advance(1.1);
    expect((await call(s, 'POST', '/auth/resend', { body: { email }, headers: PC })).status).toBe(200);
    const ok = await call(s, 'POST', '/auth/verify', { body: { email, code: s.mail.codeFor(email), password: OWNER }, headers: PC });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it('the PC has a limit too: twice the other devices, and its answer does not send you to the PC', async () => {
    const email = nextEmail('rs1pc');
    await signedUpOnPc(email);
    await fillResets(s, email); // 20 from another device
    await fillResets(s, email, PC); // 20 more from the PC: 40, the PC's day
    const pc = await call(s, 'POST', '/auth/forgot', { body: { email }, headers: PC });
    expect([pc.status, pc.body.error]).toEqual([429, 'too_many']);
    expect(pc.body.message).toBe(
      'Too many wrong codes for this email in the last day. Wait a day, then ask for a new code. If you did not ask for these codes, someone else did: your password and PIN still sign in as before.',
    );
    // Tries on the PC count for other devices too, and with the PC full as well, nothing points there.
    const elsewhere = await call(s, 'POST', '/auth/forgot', { body: { email } });
    expect(elsewhere.status).toBe(429);
    expect(elsewhere.body.message).toBe(pc.body.message);
  });

  it('an API without the PC rule (for example behind a proxy) never mentions the PC', async () => {
    const plain = await startTestServer();
    try {
      const email = nextEmail('rs1none');
      expect(await squat(plain, email)).toBe(
        'The code is wrong, and that was the last try for now: too many wrong codes for this email. Wait a day, then ask for a new code.',
      );
      const signUp = await call(plain, 'POST', '/auth/register', { body: details(email, OWNER) });
      expect([signUp.status, signUp.body.message]).toEqual([
        429,
        'Too many wrong codes for this email in the last day. Wait a day, then ask for a new code.',
      ]);
    } finally {
      await plain.close();
    }
  });
});

describe('fromThisPc: only a loopback socket, sent to a loopback name, counts', () => {
  // The API's allowed browser origins (the CORS list; these are its defaults).
  const WEB = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  const ctx = (address: string | undefined, headers: Record<string, string> = {}, url = 'http://127.0.0.1:8787/auth/forgot') =>
    ({
      env: address === undefined ? undefined : { incoming: { socket: { remoteAddress: address } } },
      req: { url, header: (name: string) => headers[name.toLowerCase()] },
    }) as unknown as Context;
  const pc = (address: string | undefined, headers?: Record<string, string>, url?: string) => fromThisPc(ctx(address, headers, url), WEB);

  it('the PC itself (and the phone through adb reverse) is loopback', () => {
    for (const a of ['127.0.0.1', '127.0.0.53', '::1', '::ffff:127.0.0.1']) expect(pc(a), a).toBe(true);
  });

  it('other devices, odd addresses and no socket are not', () => {
    for (const a of ['192.168.1.20', '10.0.0.5', '::ffff:192.168.1.20', 'fe80::1', '1270.0.0.1', '127.0.0.1.example', '']) {
      expect(pc(a), a).toBe(false);
    }
    expect(pc(undefined)).toBe(false);
  });

  it('a proxy header means the caller is elsewhere, even on loopback', () => {
    for (const h of ['x-forwarded-for', 'forwarded', 'x-real-ip']) expect(pc('127.0.0.1', { [h]: '192.168.1.20' }), h).toBe(false);
  });

  it('the request must be sent to a loopback name (no DNS rebinding)', () => {
    for (const u of ['http://localhost:8787/auth/forgot', 'http://127.0.0.1:8787/x', 'http://[::1]:8787/x']) expect(pc('127.0.0.1', {}, u), u).toBe(true);
    for (const u of ['http://attacker.example:8787/auth/forgot', 'http://192.168.1.5:8787/x', 'http://localhost.example/x', 'not a url']) {
      expect(pc('127.0.0.1', {}, u), u).toBe(false);
    }
  });

  it("a browser on the PC counts only on Nami's own web app, not on any other page", () => {
    for (const o of WEB) expect(pc('127.0.0.1', { origin: o }), o).toBe(true);
    for (const o of ['https://example.com', 'http://localhost:3000', 'null', 'http://localhost:5173.example.com', '']) {
      expect(pc('127.0.0.1', { origin: o }), o).toBe(false);
    }
  });
});

describe('RS1 through the app with the real check: a page on another site does not count as the PC', () => {
  it('server.ts gives the check the CORS list (the web app the API allows)', () => {
    const server = readFileSync(join(__dirname, '..', 'src', 'server.ts'), 'utf8');
    expect(server).toContain('isThisPc: config.production ? () => false : (c) => fromThisPc(c, config.corsOrigins)');
  });

  it("on a loopback socket, another site gets nothing and Nami's web app signs up", async () => {
    const real = await startTestServer({ isThisPc: (c) => fromThisPc(c, ['http://localhost:5173']) });
    try {
      const email = nextEmail('rs1o');
      await squat(real, email);
      // The request as the Node server sees it: a loopback socket, and the Origin the browser sends.
      const fromBrowserOnPc = (origin: string, contentType: string) =>
        real.app.request(
          '/auth/register',
          { method: 'POST', headers: { Origin: origin, 'Content-Type': contentType }, body: JSON.stringify(details(email, OWNER)) },
          { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
        );
      // Any website may send this plain POST without asking first. It is never the PC (fromThisPc,
      // tested above), and since re-check 2 (RN2) the app refuses other sites' pages before /auth.
      const page = await fromBrowserOnPc('https://example.com', 'text/plain;charset=UTF-8');
      expect(page.status).toBe(403);
      expect(((await page.json()) as { error: string }).error).toBe('forbidden_origin');
      // Nami's own web app on the PC gets through.
      expect((await fromBrowserOnPc('http://localhost:5173', 'application/json')).status).toBe(201);
    } finally {
      await real.close();
    }
  });
});
