// Garp's stage 4 review (docs/reviews/garp-stage4.md), S1 to S4 and N3: each
// test failed on the code before the fix. In-memory PGlite and an in-memory
// mailer only: no port, no email, no files.
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DevAuth } from '../src/auth/verifier';
import { loadConfig } from '../src/config';
import { TEST_SECRET, call, nextEmail, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

const PASSWORD = 'Secret1234';
const person = (email = nextEmail('rev')) => ({
  email,
  password: PASSWORD,
  first_name: 'Rosa',
  last_name: 'Reyes',
  birth_date: '1992-03-04',
});
/** A 6-digit code that is surely not `code`. */
const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');

async function signUp(s: TestServer = server) {
  const body = person();
  expect((await call(s, 'POST', '/auth/register', { body })).status).toBe(201);
  return body.email;
}
async function account(s: TestServer = server) {
  const email = await signUp(s);
  const v = await call(s, 'POST', '/auth/verify', { body: { email, code: s.mail.codeFor(email), password: PASSWORD } });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return { email, token: v.body.access_token as string, id: v.body.user.id as string };
}
const verify = (email: string, code: string) => call(server, 'POST', '/auth/verify', { body: { email, code, password: PASSWORD } });
const reset = (email: string, code: string, password = 'NewSecret55') => call(server, 'POST', '/auth/reset', { body: { email, code, password } });

describe('S1: wrong codes count per email over an hour and a day, across new codes', () => {
  it('sign-up codes: a new code does not give new guesses; the hour limit blocks even the right code', async () => {
    const email = await signUp();
    const code1 = server.mail.codeFor(email);
    for (let i = 0; i < 5; i++) expect((await verify(email, wrongOf(code1))).body.error).toBe('code_wrong');

    server.clock.advance(1.1);
    expect((await call(server, 'POST', '/auth/resend', { body: { email } })).status).toBe(200);
    const code2 = server.mail.codeFor(email);
    for (let i = 0; i < 3; i++) expect((await verify(email, wrongOf(code2))).body.error).toBe('code_wrong');

    server.clock.advance(1.1);
    expect((await call(server, 'POST', '/auth/resend', { body: { email } })).status).toBe(200);
    const code3 = server.mail.codeFor(email);
    for (let i = 0; i < 2; i++) await verify(email, wrongOf(code3));

    // 10 wrong codes this hour: even the right one is refused now, with a clear answer.
    const blocked = await verify(email, code3);
    expect([blocked.status, blocked.body.error]).toEqual([429, 'too_many']);
    expect(blocked.body.message).toMatch(/Too many wrong codes.*hour/);
    // No new code either, and no email goes out.
    server.clock.advance(1.1);
    const sent = server.mail.sent.length;
    const again = await call(server, 'POST', '/auth/resend', { body: { email } });
    expect([again.status, again.body.error]).toEqual([429, 'too_many']);
    expect(server.mail.sent.length).toBe(sent);

    // An hour after the last code's last possible try (it works 15 minutes), it works again.
    server.clock.advance(76);
    expect((await call(server, 'POST', '/auth/resend', { body: { email } })).status).toBe(200);
    expect((await verify(email, server.mail.codeFor(email))).status).toBe(200);
  });

  it('reset codes: at most 20 wrong codes a day, whatever the hours in between', async () => {
    const { email } = await account();
    const burnOneCode = async () => {
      expect((await call(server, 'POST', '/auth/forgot', { body: { email } })).status).toBe(200);
      const code = server.mail.codeFor(email);
      for (let i = 0; i < 5; i++) expect((await reset(email, wrongOf(code))).body.error).toBe('code_wrong');
    };
    await burnOneCode();
    server.clock.advance(1.1);
    await burnOneCode();
    server.clock.advance(1.1);
    expect((await call(server, 'POST', '/auth/forgot', { body: { email } })).body.error).toBe('too_many');

    server.clock.advance(76);
    await burnOneCode();
    server.clock.advance(1.1);
    await burnOneCode();
    server.clock.advance(76);
    // 20 wrong codes today: no new code until the day is over, even though the hour is.
    const day = await call(server, 'POST', '/auth/forgot', { body: { email } });
    expect([day.status, day.body.error]).toEqual([429, 'too_many']);
    expect(day.body.message).toMatch(/Too many wrong codes.*day/);
    // Someone else may have filled it (self-review finding 2): the answer says the sign-in still works.
    expect(day.body.message).toMatch(/your password and PIN still sign in/);

    server.clock.advance(24 * 60);
    expect((await call(server, 'POST', '/auth/forgot', { body: { email } })).status).toBe(200);
    expect((await reset(email, server.mail.codeFor(email))).status).toBe(200);
  });

  it('guesses sent at the same moment cannot pass the hour limit (self-review finding 1)', async () => {
    const { email } = await account();
    const wrongs = async (n: number) => {
      const code = server.mail.codeFor(email);
      for (let i = 0; i < n; i++) expect((await reset(email, wrongOf(code))).body.error).toBe('code_wrong');
    };
    await call(server, 'POST', '/auth/forgot', { body: { email } });
    await wrongs(5);
    server.clock.advance(1.1);
    await call(server, 'POST', '/auth/forgot', { body: { email } });
    await wrongs(4);
    server.clock.advance(1.1);
    // 9 wrong this hour, and a fresh code with all 5 of its tries: one more guess fits.
    expect((await call(server, 'POST', '/auth/forgot', { body: { email } })).status).toBe(200);
    const code = server.mail.codeFor(email);
    const answers = await Promise.all(Array.from({ length: 5 }, () => reset(email, wrongOf(code))));
    expect(answers.filter((a) => a.body.error === 'code_wrong')).toHaveLength(1);
    expect(answers.filter((a) => a.status === 429)).toHaveLength(4);
  });

  it('tries made late in the life of a code still count for a full hour (self-review finding 4)', async () => {
    const { email } = await account();
    await call(server, 'POST', '/auth/forgot', { body: { email } });
    const first = server.mail.codeFor(email);
    server.clock.advance(14);
    for (let i = 0; i < 5; i++) await reset(email, wrongOf(first));
    server.clock.advance(1.1);
    await call(server, 'POST', '/auth/forgot', { body: { email } });
    const second = server.mail.codeFor(email);
    for (let i = 0; i < 5; i++) await reset(email, wrongOf(second));
    // 61 minutes after the first code was made, but only 47 after its tries: still 10 this hour.
    server.clock.advance(61 - 15.1);
    const refused = await call(server, 'POST', '/auth/forgot', { body: { email } });
    expect([refused.status, refused.body.error]).toEqual([429, 'too_many']);
  });

  it('the right code does not count as a wrong one', async () => {
    const { email } = await account();
    for (let n = 0; n < 12; n++) {
      server.clock.advance(1.1);
      expect((await call(server, 'POST', '/auth/forgot', { body: { email } })).status).toBe(200);
      const password = `Fresh${n}pass99`;
      expect((await reset(email, server.mail.codeFor(email), password)).status).toBe(200);
    }
  });
});

describe('self-review finding 3: the reset says nothing about the username before the code is right', () => {
  it('a new password equal to the username gets the code answer first; with the right code, the rule, and the code still works', async () => {
    const email = nextEmail('uname');
    const username = `rosa${Date.now() % 100000}x1`;
    expect((await call(server, 'POST', '/auth/register', { body: { ...person(email), username } })).status).toBe(201);
    expect((await verify(email, server.mail.codeFor(email))).status).toBe(200);
    server.clock.advance(1.1);
    await call(server, 'POST', '/auth/forgot', { body: { email } });
    const code = server.mail.codeFor(email);
    // A wrong code: the code answer, not the password rule (no probe for the username).
    expect((await reset(email, wrongOf(code), username)).body.error).toBe('code_wrong');
    // The right code: now the rule, and the code is not used up by it.
    const rule = await reset(email, code, username);
    expect([rule.status, rule.body.error]).toEqual([400, 'bad_request']);
    expect(JSON.stringify(rule.body)).toMatch(/Must not be your email or username/);
    expect((await reset(email, code, 'Proper2026pass')).status).toBe(200);
  });
});

describe('S2: a password reset removes the PIN', () => {
  it('a PIN set before the reset no longer signs in; the answer says the PIN was removed', async () => {
    const a = await account();
    const pin = await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '482915' } });
    expect(pin.body.user.has_pin).toBe(true);
    expect((await call(server, 'POST', '/auth/login', { body: { identifier: a.email, pin: '482915' } })).status).toBe(200);

    server.clock.advance(1.1);
    await call(server, 'POST', '/auth/forgot', { body: { email: a.email } });
    const r = await reset(a.email, server.mail.codeFor(a.email));
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ has_pin: false, pin_locked: false });
    expect(r.body.pin_removed).toBe(true);

    const withPin = await call(server, 'POST', '/auth/login', { body: { identifier: a.email, pin: '482915' } });
    expect([withPin.status, withPin.body.error]).toEqual([401, 'bad_credentials']);
    expect((await call(server, 'GET', '/api/me', { token: r.body.access_token })).body.user.has_pin).toBe(false);
  });

  it('without a PIN the reset says nothing was removed', async () => {
    const a = await account();
    server.clock.advance(1.1);
    await call(server, 'POST', '/auth/forgot', { body: { email: a.email } });
    const r = await reset(a.email, server.mail.codeFor(a.email));
    expect([r.status, r.body.pin_removed]).toEqual([200, false]);
  });
});

describe('S3: row-level security on every table', () => {
  it('every table in the public schema has it on (closes the public REST access on Supabase)', async () => {
    const tables = await server.db.execute(
      sql`SELECT c.relname AS name, c.relrowsecurity AS rls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname`,
    );
    const rows = tables.rows as Array<{ name: string; rls: boolean }>;
    expect(rows.map((r) => r.name)).toContain('auth_codes');
    expect(rows.filter((r) => !r.rls).map((r) => r.name)).toEqual([]);
  });
});

describe('S4: the settings never turn on the dev sign-in', () => {
  it('whatever HOST and DEV_LOGIN_CODE say; a leftover DEV_LOGIN_CODE only prints a note', () => {
    for (const HOST of ['127.0.0.1', 'localhost', '::1', '0.0.0.0', '192.168.1.20']) {
      for (const DEV_LOGIN_CODE of [undefined, 'long-enough-code', 'short']) {
        const c = loadConfig({ HOST, DEV_LOGIN_CODE });
        expect(c.devLoginEnabled, `${HOST} ${DEV_LOGIN_CODE}`).toBe(false);
        if (DEV_LOGIN_CODE) expect(c.devLoginNote).toMatch(/DEV_LOGIN_CODE is no longer used/);
        else expect(c.devLoginNote).toBeNull();
      }
    }
  });

  it('an app built from those settings has no dev sign-in', async () => {
    const config = loadConfig({ HOST: '127.0.0.1', DEV_LOGIN_CODE: 'long-enough-code' });
    const own = await startTestServer({ devLoginEnabled: config.devLoginEnabled });
    try {
      expect((await call(own, 'POST', '/auth/dev-login', { body: { email: 'demo@nami.local', code: 'long-enough-code' } })).status).toBe(404);
    } finally {
      await own.close();
    }
  });

  it('the dev sign-in (tests only) raises the session version when it confirms a user from before accounts', async () => {
    const id = '0190a000-0000-7000-8000-00000000beef';
    const email = nextEmail('legacy');
    await server.db.execute(sql`INSERT INTO app_users (id, email, display_name) VALUES (${id}, ${email}, 'Legacy')`);
    await server.db.execute(sql`INSERT INTO user_sync_counters (user_id, last_seq) VALUES (${id}, 0)`);
    const oldToken = (await new DevAuth(TEST_SECRET, 30).issue(id, 0)).token;
    const dev = await call(server, 'POST', '/auth/dev-login', { body: { email } });
    expect(dev.status).toBe(200);
    expect((await call(server, 'GET', '/api/me', { token: dev.body.access_token })).status).toBe(200);
    // A token from before (session version 0) does not come back to life.
    expect((await call(server, 'GET', '/api/me', { token: oldToken })).status).toBe(401);
  });
});

describe('N3: a request limit per device on /auth', () => {
  it('too many sign-in requests from one address get 429 for a while; other paths are not limited', async () => {
    const own = await startTestServer({ authRateLimit: { max: 3, windowMinutes: 10 } });
    try {
      const login = () => call(own, 'POST', '/auth/login', { body: { identifier: 'someone@nami.local', password: 'Wrong12345' } });
      for (let i = 0; i < 3; i++) expect((await login()).status).toBe(401);
      const limited = await login();
      expect([limited.status, limited.body.error]).toEqual([429, 'too_many']);
      expect((await call(own, 'GET', '/health')).status).toBe(200);
      own.clock.advance(10.1);
      expect((await login()).status).toBe(401);
    } finally {
      await own.close();
    }
  });
});
