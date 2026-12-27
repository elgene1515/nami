// Stage 4 part B: accounts. Sign up with email (username optional), confirm
// with an emailed code, sign in with a password or a PIN, the locks, password
// reset, personal details, and the dev sign-in switched off for the apps.
// In-memory PGlite and an in-memory mailer only: no port, no email, no files.
import { PGlite } from '@electric-sql/pglite';
import { devUserId } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { DevAuth } from '../src/auth/verifier';
import { MIGRATIONS_DIR } from '../src/db/client';
import * as schema from '../src/db/schema';
import { OutboxMailer, RoutingMailer, SmtpMailer, codeEmail, isMadeUpAddress } from '../src/mail/mailer';
import { Device, MemoryMailer, TEST_SECRET, TestClock, call, create, nextEmail, rows, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

const PASSWORD = 'Secret1234';
const person = (over: Record<string, unknown> = {}) => ({
  email: nextEmail('juan'),
  password: PASSWORD,
  first_name: 'Juan',
  middle_name: 'Santos',
  last_name: 'dela Cruz',
  suffix: 'Jr.',
  birth_date: '1990-05-15',
  mobile_number: '0917 123 4567',
  address: '12 Mabini St, Manila',
  ...over,
});

async function register(s: TestServer, body: Record<string, unknown>) {
  return call(s, 'POST', '/auth/register', { body });
}

/** Signs up and confirms; returns the token and user. */
async function newAccount(s: TestServer = server, over: Record<string, unknown> = {}) {
  const body = person(over);
  const r = await register(s, body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const v = await call(s, 'POST', '/auth/verify', { body: { email: body.email, code: s.mail.codeFor(body.email as string), password: body.password } });
  expect(v.status, JSON.stringify(v.body)).toBe(200);
  return { email: body.email as string, token: v.body.access_token as string, user: v.body.user };
}

/** Confirms with a code (and by default the password every test person signs up with). */
const verify = (email: string, code: string, password = PASSWORD, s = server) => call(s, 'POST', '/auth/verify', { body: { email, code, password } });
const loginPw = (identifier: string, password = PASSWORD, s = server) => call(s, 'POST', '/auth/login', { body: { identifier, password } });
const loginPin = (identifier: string, pin: string, s = server) => call(s, 'POST', '/auth/login', { body: { identifier, pin } });

describe('sign up and confirm the email', () => {
  it('saves the account, emails a code, and only the code makes it usable', async () => {
    const body = person({ email: '  Juan.Up@Nami.LOCAL ', username: 'Juan.DC' });
    const r = await register(server, body);
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ ok: true, email: 'juan.up@nami.local', delivery: 'outbox' });
    const mail = server.mail.sent.at(-1)!;
    expect(mail.to).toBe('juan.up@nami.local');
    expect(mail.subject).toMatch(/sign-up code/);

    // Not before the code: the right password says "confirm first", a wrong one says nothing more.
    const early = await loginPw('juan.up@nami.local');
    expect([early.status, early.body.error]).toEqual([403, 'not_verified']);
    expect((await loginPw('juan.up@nami.local', 'Wrong12345')).status).toBe(401);

    // The id comes from the email, so a server reset gives the same id again (phone upload, 03-sync.md section 13).
    const row = await server.db.select({ id: schema.app_users.id }).from(schema.app_users).where(sql`${schema.app_users.email} = 'juan.up@nami.local'`);
    expect(row).toEqual([{ id: devUserId('juan.up@nami.local') }]);

    const code = server.mail.codeFor('juan.up@nami.local');
    const wrong = await verify('juan.up@nami.local', code === '000000' ? '111111' : '000000');
    expect([wrong.status, wrong.body.error, wrong.body.message]).toEqual([400, 'code_wrong', 'The code is wrong. 4 tries left.']);
    const ok = await verify('JUAN.UP@nami.local', code);
    expect(ok.status).toBe(200);
    expect(ok.body.user).toEqual({
      id: expect.any(String),
      email: 'juan.up@nami.local',
      display_name: 'Juan dela Cruz Jr.',
      username: 'juan.dc',
      first_name: 'Juan',
      middle_name: 'Santos',
      last_name: 'dela Cruz',
      suffix: 'Jr.',
      birth_date: '1990-05-15',
      mobile_number: '0917 123 4567',
      address: '12 Mabini St, Manila',
      has_pin: false,
      pin_locked: false,
    });

    // The token works; /api/me has the same details and never a hash.
    const me = await call(server, 'GET', '/api/me', { token: ok.body.access_token });
    expect(me.body.user).toEqual(ok.body.user);
    expect(JSON.stringify(me.body)).not.toMatch(/hash|failures|session_version/);
    const cats = await call(server, 'GET', '/api/categories', { token: ok.body.access_token });
    expect(cats.body.categories.length).toBeGreaterThan(0);

    // A used code does not work again; a confirmed email answers like an unknown one.
    const again = await verify('juan.up@nami.local', code);
    expect([again.status, again.body.error]).toEqual([400, 'code_expired']);
    expect((await verify('nobody.at.all@nami.local', code)).body).toEqual(again.body);
    // Signing in with the username (any case) or the email works now.
    expect((await loginPw('JUAN.DC')).status).toBe(200);
    expect((await loginPw(' juan.up@NAMI.local ')).status).toBe(200);
  });

  it('checks every field and refuses fields it does not know', async () => {
    const bad = await register(server, person({ first_name: ' ', last_name: 'Cruz3', birth_date: '2999-01-01', password: 'short', mobile_number: 'call me', suffix: 'Jr.!!' }));
    expect(bad.status).toBe(400);
    const fieldsWithErrors = (bad.body.details as string[]).map((d) => d.split(':')[0]).sort();
    expect(fieldsWithErrors).toEqual(['birth_date', 'first_name', 'last_name', 'mobile_number', 'password', 'suffix']);
    expect((await register(server, { ...person(), is_admin: true })).status).toBe(400);
    expect((await register(server, { ...person(), password: 12345678 })).status).toBe(400);
    expect((await register(server, person({ email: 'not-an-email' }))).status).toBe(400);
    expect((await register(server, person({ password: 'onlyletters' }))).body.details).toContain('password: Use at least one letter and one digit');
  });

  it('one account per email and per username; an unconfirmed sign-up can be done again', async () => {
    const taken = await newAccount(server, { username: 'taken.name' });
    const sameEmail = await register(server, person({ email: taken.email }));
    expect([sameEmail.status, sameEmail.body.error]).toEqual([409, 'email_taken']);
    const sameUser = await register(server, person({ username: 'Taken.Name' }));
    expect([sameUser.status, sameUser.body.error]).toEqual([409, 'username_taken']);

    // Never confirmed: signing up again replaces the details, same account. Stage 5
    // (option A): from another device only once the first code no longer works.
    const body = person();
    await register(server, body);
    const first = await call(server, 'POST', '/auth/login', { body: { identifier: body.email, password: PASSWORD } });
    expect(first.body.error).toBe('not_verified');
    server.clock.advance(1.1);
    const early = await register(server, { ...body, first_name: 'Pedro', password: 'Another123' });
    expect([early.status, early.body.error]).toEqual([409, 'signup_waiting']);
    server.clock.advance(15);
    const again = await register(server, { ...body, first_name: 'Pedro', password: 'Another123' });
    expect(again.status).toBe(201);
    const v = await verify(body.email, server.mail.codeFor(body.email), 'Another123');
    expect(v.body.user.first_name).toBe('Pedro');
    expect((await loginPw(body.email, 'Another123')).status).toBe(200);
    expect((await loginPw(body.email, PASSWORD)).status).toBe(401);
  });

  it('someone who signs up again with your email cannot get your account: confirming needs the code AND the latest password', async () => {
    const victim = person();
    await register(server, victim);
    server.clock.advance(1.1);
    // Stage 5 (option A): while the owner's code works, another device cannot replace the sign-up.
    const blocked = await register(server, { ...victim, password: 'Attacker99' });
    expect([blocked.status, blocked.body.error]).toEqual([409, 'signup_waiting']);
    server.clock.advance(15);
    // Once it expired, someone else signs up again with the same email and their own password.
    expect((await register(server, { ...victim, password: 'Attacker99' })).status).toBe(201);
    const code = server.mail.codeFor(victim.email); // only the email's owner sees it
    const refused = await verify(victim.email, code, PASSWORD);
    expect([refused.status, refused.body.error]).toEqual([401, 'bad_credentials']);
    // Still not confirmed: the other password does not sign in.
    expect((await loginPw(victim.email, 'Attacker99')).body.error).toBe('not_verified');
    // The owner signs up again (their password) once that code expired, and the new code confirms it.
    server.clock.advance(16);
    expect((await register(server, victim)).status).toBe(201);
    expect((await verify(victim.email, server.mail.codeFor(victim.email))).status).toBe(200);
    expect((await loginPw(victim.email, 'Attacker99')).status).toBe(401);
    expect((await loginPw(victim.email)).status).toBe(200);
  });

  it('a wrong password when confirming does not use up the code', async () => {
    const body = person();
    await register(server, body);
    const code = server.mail.codeFor(body.email);
    for (let i = 0; i < 4; i++) expect((await verify(body.email, code, 'Wrong12345')).status).toBe(401);
    expect((await verify(body.email, code)).status).toBe(200);
  });

  it('a sign-up that is never confirmed does not keep its username', async () => {
    const squat = person({ username: 'popular.name' });
    expect((await register(server, squat)).status).toBe(201);
    const real = await newAccount(server, { username: 'Popular.Name' });
    expect(real.user.username).toBe('popular.name');
    // The unconfirmed one lost it; a confirmed account keeps it.
    const rows2 = await server.db.select({ username: schema.app_users.username }).from(schema.app_users).where(sql`${schema.app_users.email} = ${squat.email}`);
    expect(rows2).toEqual([{ username: null }]);
    const other = await newAccount();
    const taken = await call(server, 'POST', '/account/profile', {
      token: other.token,
      body: { username: 'popular.name', first_name: 'Ana', middle_name: null, last_name: 'Cruz', suffix: null, birth_date: '1991-01-01', mobile_number: null, address: null },
    });
    expect([taken.status, taken.body.error]).toEqual([409, 'username_taken']);
  });
});

describe('email codes', () => {
  it('expire after 15 minutes; a new one at most once a minute; the old one stops working', async () => {
    const body = person();
    await register(server, body);
    const first = server.mail.codeFor(body.email);
    const tooSoon = await call(server, 'POST', '/auth/resend', { body: { email: body.email } });
    expect([tooSoon.status, tooSoon.body.error]).toEqual([429, 'too_many']);

    server.clock.advance(16);
    const late = await verify(body.email, first);
    expect([late.status, late.body.error]).toEqual([400, 'code_expired']);

    const resend = await call(server, 'POST', '/auth/resend', { body: { email: body.email } });
    expect(resend.body).toEqual({ ok: true, email: body.email, delivery: 'outbox' });
    const second = server.mail.codeFor(body.email);
    if (second !== first) {
      expect((await verify(body.email, first)).body.error).toBe('code_wrong');
    }
    expect((await verify(body.email, second)).status).toBe(200);
  });

  it('allow 5 tries; after that even the right code is refused', async () => {
    const body = person();
    await register(server, body);
    const code = server.mail.codeFor(body.email);
    const wrongCode = code === '123123' ? '321321' : '123123';
    const answers = [];
    for (let i = 0; i < 5; i++) answers.push((await verify(body.email, wrongCode)).body.message);
    expect(answers.at(-1)).toBe('The code is wrong, and that was the last try. Ask for a new code.');
    expect(answers[0]).toBe('The code is wrong. 4 tries left.');
    expect((await verify(body.email, code)).body.error).toBe('code_expired');
    // Not 6 digits: refused before it counts.
    expect((await verify(body.email, '12ab')).status).toBe(400);
  });

  it('resend and forgot answer the same for an email with no account (nothing is sent)', async () => {
    const before = server.mail.sent.length;
    const a = await call(server, 'POST', '/auth/resend', { body: { email: 'nobody@nami.local' } });
    const b = await call(server, 'POST', '/auth/forgot', { body: { email: 'nobody@nami.local' } });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body).toEqual({ ok: true, email: 'nobody@nami.local', delivery: 'outbox' });
    expect(server.mail.sent.length).toBe(before);
  });

  it('a mail server that fails gives a clear 503; asking again works at once (the unsent code is dropped)', async () => {
    const body = person();
    server.mail.fail = true;
    const r = await register(server, body);
    server.mail.fail = false;
    expect([r.status, r.body.error]).toEqual([503, 'email_failed']);
    // No minute to wait: the code that never went out does not count.
    expect((await call(server, 'POST', '/auth/resend', { body: { email: body.email } })).status).toBe(200);
    expect((await verify(body.email, server.mail.codeFor(body.email))).status).toBe(200);
  });

  it('two requests for a new code at the same moment send only one', async () => {
    const body = person();
    await register(server, body);
    server.clock.advance(1.1);
    const before = server.mail.sent.length;
    const both = await Promise.all([
      call(server, 'POST', '/auth/resend', { body: { email: body.email } }),
      call(server, 'POST', '/auth/resend', { body: { email: body.email } }),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 429]);
    expect(server.mail.sent.length).toBe(before + 1);
    expect((await verify(body.email, server.mail.codeFor(body.email))).status).toBe(200);
  });
});

describe('password sign-in', () => {
  it('5 wrong passwords lock it for 15 minutes; then the right one works', async () => {
    const a = await newAccount();
    const unknown = await loginPw('nobody.here@nami.local');
    expect([unknown.status, unknown.body.message]).toEqual([401, 'The email, username or password is wrong.']);
    for (let i = 0; i < 4; i++) expect((await loginPw(a.email, 'Wrong12345')).status).toBe(401);
    const fifth = await loginPw(a.email, 'Wrong12345');
    expect([fifth.status, fifth.body.error]).toEqual([429, 'locked']);
    expect(fifth.body.message).toMatch(/locked for 15 more minutes/);
    // Locked: even the right password waits.
    expect((await loginPw(a.email)).body.error).toBe('locked');
    server.clock.advance(14);
    expect((await loginPw(a.email)).body.message).toMatch(/1 more minute/);
    server.clock.advance(1.5);
    expect((await loginPw(a.email)).status).toBe(200);
    // A success starts the count again.
    for (let i = 0; i < 4; i++) await loginPw(a.email, 'Wrong12345');
    expect((await loginPw(a.email)).status).toBe(200);
    expect((await loginPw(a.email, 'Wrong12345')).status).toBe(401);
  });

  it('tries sent at the same time cannot get past the limit', async () => {
    const a = await newAccount();
    const answers = await Promise.all(Array.from({ length: 8 }, () => loginPw(a.email, 'Wrong12345')));
    expect(answers.filter((r) => r.status === 401).length).toBeLessThanOrEqual(4);
    expect(answers.some((r) => r.body.error === 'locked')).toBe(true);
    expect((await loginPw(a.email)).body.error).toBe('locked');
  });
});

describe('PIN sign-in', () => {
  it('is set with the password, works like a password, and locks after 5 wrong PINs until a password sign-in', async () => {
    const a = await newAccount(server, { username: nextEmail('pin').split('@')[0] });
    const username = a.user.username as string;
    expect((await loginPin(a.email, '482915')).status).toBe(401); // no PIN yet

    const wrongPw = await call(server, 'POST', '/account/pin', { token: a.token, body: { password: 'Wrong12345', pin: '482915' } });
    expect([wrongPw.status, wrongPw.body.error]).toEqual([403, 'bad_credentials']);
    const weak = await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '123456' } });
    expect(weak.status).toBe(400);
    expect((await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '1111111' } })).status).toBe(400);
    const set = await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '482915' } });
    expect(set.status).toBe(200);
    expect(set.body.user).toMatchObject({ has_pin: true, pin_locked: false });

    // Email or username plus the PIN, like a password.
    const byPin = await loginPin(username, '482915');
    expect(byPin.status).toBe(200);
    expect((await call(server, 'GET', '/api/wallets', { token: byPin.body.access_token })).status).toBe(200);
    expect((await loginPin(a.email, '482915')).status).toBe(200);

    const messages = [];
    for (let i = 0; i < 4; i++) messages.push((await loginPin(a.email, '000111')).body.message);
    expect(messages).toEqual([
      'Wrong PIN. 4 tries left before PIN sign-in locks.',
      'Wrong PIN. 3 tries left before PIN sign-in locks.',
      'Wrong PIN. 2 tries left before PIN sign-in locks.',
      'Wrong PIN. 1 try left before PIN sign-in locks.',
    ]);
    const fifth = await loginPin(a.email, '000111');
    expect([fifth.status, fifth.body.error]).toEqual([429, 'pin_locked']);
    // Locked: the right PIN is refused too, on any device, however long one waits.
    server.clock.advance(60 * 24);
    expect((await loginPin(a.email, '482915')).body.error).toBe('pin_locked');
    expect((await call(server, 'GET', '/api/me', { token: a.token })).body.user.pin_locked).toBe(true);
    // One password sign-in unlocks it.
    expect((await loginPw(a.email)).body.user.pin_locked).toBe(false);
    expect((await loginPin(a.email, '482915')).status).toBe(200);

    // Change it, then remove it (both need the password).
    expect((await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '730264' } })).status).toBe(200);
    expect((await loginPin(a.email, '482915')).status).toBe(401);
    expect((await loginPin(a.email, '730264')).status).toBe(200);
    expect((await call(server, 'POST', '/account/pin/remove', { token: a.token, body: { password: 'Wrong12345' } })).status).toBe(403);
    const removed = await call(server, 'POST', '/account/pin/remove', { token: a.token, body: { password: PASSWORD } });
    expect(removed.body.user.has_pin).toBe(false);
    expect((await loginPin(a.email, '730264')).status).toBe(401);
  });

  it('PIN tries sent at the same time cannot get past 5', async () => {
    const a = await newAccount();
    await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '482915' } });
    const answers = await Promise.all(Array.from({ length: 9 }, () => loginPin(a.email, '000111')));
    expect(answers.filter((r) => r.status === 401).length).toBeLessThanOrEqual(4);
    expect((await loginPin(a.email, '482915')).body.error).toBe('pin_locked');
  });
});

describe('forgot password', () => {
  it('a reset code sets a new password, unlocks it, removes the PIN, and signs out every other device', async () => {
    const a = await newAccount();
    await call(server, 'POST', '/account/pin', { token: a.token, body: { password: PASSWORD, pin: '482915' } });
    for (let i = 0; i < 5; i++) await loginPin(a.email, '000111');
    for (let i = 0; i < 5; i++) await loginPw(a.email, 'Wrong12345');
    expect((await loginPw(a.email)).body.error).toBe('locked');

    const f = await call(server, 'POST', '/auth/forgot', { body: { email: a.email } });
    expect(f.body).toEqual({ ok: true, email: a.email, delivery: 'outbox' });
    expect(server.mail.sent.at(-1)!.subject).toMatch(/password reset/);
    const code = server.mail.codeFor(a.email);
    const weak = await call(server, 'POST', '/auth/reset', { body: { email: a.email, code, password: 'short' } });
    expect(weak.status).toBe(400);
    const r = await call(server, 'POST', '/auth/reset', { body: { email: a.email, code, password: 'BrandNew2026' } });
    expect(r.status).toBe(200);
    // garp-stage4 S2: the PIN goes with the reset (a new one can be set).
    expect(r.body.user).toMatchObject({ pin_locked: false, has_pin: false });
    expect(r.body.pin_removed).toBe(true);

    // The old token (another device) is signed out; the new one works.
    expect((await call(server, 'GET', '/api/me', { token: a.token })).status).toBe(401);
    expect((await call(server, 'GET', '/api/me', { token: r.body.access_token })).status).toBe(200);
    expect((await loginPw(a.email)).status).toBe(401);
    expect((await loginPw(a.email, 'BrandNew2026')).status).toBe(200);
    expect((await loginPin(a.email, '482915')).status).toBe(401);
    // The code is used up.
    expect((await call(server, 'POST', '/auth/reset', { body: { email: a.email, code, password: 'Another2026' } })).body.error).toBe('code_expired');
  });

  it('an unconfirmed account gets no reset code (it signs up again instead)', async () => {
    const body = person();
    await register(server, body);
    const before = server.mail.sent.length;
    expect((await call(server, 'POST', '/auth/forgot', { body: { email: body.email } })).status).toBe(200);
    expect(server.mail.sent.length).toBe(before);
  });
});

describe('personal details', () => {
  it('can be changed when signed in; the name in the menu follows', async () => {
    const a = await newAccount();
    const r = await call(server, 'POST', '/account/profile', {
      token: a.token,
      body: { first_name: 'Maria', middle_name: '', last_name: 'Santos', suffix: '', birth_date: '1985-02-28', mobile_number: '+63 917 000 1111', address: '', username: 'maria.s' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.user).toMatchObject({ display_name: 'Maria Santos', middle_name: null, suffix: null, address: null, username: 'maria.s', birth_date: '1985-02-28' });
    const bad = await call(server, 'POST', '/account/profile', { token: a.token, body: { first_name: 'Maria', last_name: 'Santos', birth_date: '2030-01-01' } });
    expect(bad.status).toBe(400);
    expect((await call(server, 'POST', '/account/profile', { body: { first_name: 'X', last_name: 'Y', birth_date: '2000-01-01' } })).status).toBe(401);
  });
});

describe('users from before accounts (dev sign-in) and the dev sign-in itself', () => {
  it('migration 0004 keeps a stage-3 user and data; signing up with that email keeps everything', async () => {
    const client = new PGlite();
    await client.waitReady;
    await client.exec(`SET TIME ZONE 'UTC'`);
    const db = drizzle(client, { schema });
    const files = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
    expect(files.length).toBeGreaterThanOrEqual(5);
    // The database as stages 1 to 4a left it (migrations 0000 to 0003), with a dev sign-in user and data.
    await (db as unknown as { dialect: { migrate(m: unknown, s: unknown, c: unknown): Promise<void> } }).dialect.migrate(
      files.slice(0, 4),
      (db as unknown as { session: unknown }).session,
      { migrationsFolder: MIGRATIONS_DIR },
    );
    const email = 'demo@nami.local';
    const userId = devUserId(email);
    const walletId = '0190a000-0000-7000-8000-0000000000a1';
    await db.execute(sql`INSERT INTO app_users (id, email, display_name) VALUES (${userId}, ${email}, 'Demo')`);
    await db.execute(sql`INSERT INTO user_sync_counters (user_id, last_seq) VALUES (${userId}, 0)`);
    await db.execute(
      sql`INSERT INTO wallets (id, user_id, created_at, updated_at, name, kind, opening_balance_minor, account_number)
          VALUES (${walletId}, ${userId}, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 'BPI', 'bank', 150000, '1234 5678')`,
    );
    const walletBefore = (await db.execute(sql`SELECT * FROM wallets WHERE id = ${walletId}`)).rows[0];
    const userBefore = (await db.execute(sql`SELECT * FROM app_users WHERE id = ${userId}`)).rows[0] as Record<string, unknown>;

    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    expect((await db.execute(sql`SELECT * FROM wallets WHERE id = ${walletId}`)).rows[0]).toEqual(walletBefore);
    const userAfter = (await db.execute(sql`SELECT * FROM app_users WHERE id = ${userId}`)).rows[0] as Record<string, unknown>;
    expect(userAfter).toMatchObject({ ...userBefore, password_hash: null, email_verified_at: null, session_version: 0, username: null });

    const mail = new MemoryMailer();
    const clock = new TestClock();
    const auth = new DevAuth(TEST_SECRET, 30);
    const app = createApp({ db, auth, datasetId: 'test-dataset', minSchemaVersion: 1, corsOrigins: [], mailer: mail, now: clock.now });
    const own = { app, db, datasetId: 'test-dataset', mail, clock, close: () => client.close() } as TestServer;

    // An old token (from the dev sign-in) stops working: not confirmed.
    const oldToken = (await auth.issue(userId)).token;
    expect((await call(own, 'GET', '/api/wallets', { token: oldToken })).status).toBe(401);
    // Sign-in says what to do; dev sign-in is off in an app built like server.ts.
    const tryLogin = await call(own, 'POST', '/auth/login', { body: { identifier: email, password: PASSWORD } });
    expect([tryLogin.status, tryLogin.body.error]).toEqual([401, 'not_registered']);
    expect((await call(own, 'POST', '/auth/dev-login', { body: { email } })).status).toBe(404);
    expect((await call(own, 'GET', '/health')).body.dev_login_code_required).toBe(false);

    // Sign up with the same email, confirm: same user id, same wallet.
    expect((await call(own, 'POST', '/auth/register', { body: person({ email }) })).status).toBe(201);
    const v = await verify(email, mail.codeFor(email), PASSWORD, own);
    expect(v.body.user.id).toBe(userId);
    // The token from before accounts stays refused after confirming (the session version went up).
    expect((await call(own, 'GET', '/api/wallets', { token: oldToken })).status).toBe(401);
    const wallets = await call(own, 'GET', '/api/wallets', { token: v.body.access_token });
    expect(wallets.body.wallets.map((w: { id: string; account_number: string }) => [w.id, w.account_number])).toEqual([[walletId, '1234 5678']]);
    await client.close();
  });

  it('the dev sign-in (tests only here) gives a confirmed user and never sends a hash', async () => {
    const r = await call(server, 'POST', '/auth/dev-login', { body: { email: nextEmail() } });
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toMatch(/hash/);
    expect((await call(server, 'GET', '/api/me', { token: r.body.access_token })).status).toBe(200);
    // Push still works for such a user (the sync tests use it).
    const d = new Device(server, { token: r.body.access_token, userId: r.body.user.id });
    const w = await create(d, 'wallets', rows.wallet(r.body.user.id, { name: 'Cash' }));
    expect(w.name).toBe('Cash');
  });

  it('a token for a user that does not exist, or with a forged session version, is refused', async () => {
    const auth = new DevAuth(TEST_SECRET, 30);
    expect((await call(server, 'GET', '/api/me', { token: (await auth.issue('0190a000-0000-7000-8000-00000000dead')).token })).status).toBe(401);
    const a = await newAccount();
    expect((await call(server, 'GET', '/api/me', { token: (await auth.issue(a.user.id, 7)).token })).status).toBe(401);
    // Confirming raised the session version to 1: a token without it (or with 0) is refused.
    expect((await call(server, 'GET', '/api/me', { token: (await auth.issue(a.user.id, 0)).token })).status).toBe(401);
    expect((await call(server, 'GET', '/api/me', { token: (await auth.issue(a.user.id, 1)).token })).status).toBe(200);
  });

  it('the dev sign-in never opens an email that has a password; a dev user can still sign up and keep the data', async () => {
    const a = await newAccount();
    const refused = await call(server, 'POST', '/auth/dev-login', { body: { email: a.email } });
    expect([refused.status, refused.body.error]).toEqual([409, 'email_taken']);
    const pending = person();
    await register(server, pending);
    expect((await call(server, 'POST', '/auth/dev-login', { body: { email: pending.email } })).status).toBe(409);

    // A dev user (confirmed by the dev sign-in, no password) is not stuck: sign up, confirm, same id and data.
    const email = nextEmail('devuser');
    const dev = await call(server, 'POST', '/auth/dev-login', { body: { email } });
    const d = new Device(server, { token: dev.body.access_token, userId: dev.body.user.id });
    await create(d, 'wallets', rows.wallet(dev.body.user.id, { name: 'Kept' }));
    expect((await register(server, person({ email }))).status).toBe(201);
    // Not usable again until confirmed: the dev token stops working.
    expect((await call(server, 'GET', '/api/me', { token: dev.body.access_token })).status).toBe(401);
    const v = await verify(email, server.mail.codeFor(email));
    expect(v.body.user.id).toBe(dev.body.user.id);
    const wallets = await call(server, 'GET', '/api/wallets', { token: v.body.access_token });
    expect(wallets.body.wallets.map((w: { name: string }) => w.name)).toEqual(['Kept']);
    expect((await call(server, 'GET', '/api/me', { token: dev.body.access_token })).status).toBe(401);
  });
});

describe('where email goes', () => {
  it('made-up addresses never go to a real mail server', () => {
    for (const e of ['demo@nami.local', 'a@b.test', 'x@example.com', 'x@sub.example', 'x@host.localhost', 'x@y.invalid']) expect(isMadeUpAddress(e), e).toBe(true);
    for (const e of ['juan@gmail.com', 'me@company.ph', 'x@examples.com', 'x@local.ph']) expect(isMadeUpAddress(e), e).toBe(false);
  });

  it('routes real addresses to SMTP when set up, everything else to the outbox file', async () => {
    const written: Array<[string, string]> = [];
    const outbox = new OutboxMailer('C:/nami-test-outbox', (f, t) => void written.push([f, t]), () => new Date('2026-12-23T01:02:03.004Z'));
    const sentBySmtp: unknown[] = [];
    let transports = 0;
    const smtp = new SmtpMailer({ host: 'smtp.example.com', port: 587, secure: false, user: 'u', pass: 'p', from: 'Nami <app@example.com>' }, async () => {
      transports++;
      return { sendMail: async (m: unknown) => void sentBySmtp.push(m) };
    });
    const both = new RoutingMailer(outbox, smtp);
    expect(await both.send(codeEmail('verify', 'juan@gmail.com', '482915'))).toBe('email');
    expect(sentBySmtp).toEqual([{ from: 'Nami <app@example.com>', to: 'juan@gmail.com', subject: 'Nami: your sign-up code', text: expect.stringContaining('482915') }]);
    expect(await both.send(codeEmail('reset', 'demo@nami.local', '730264'))).toBe('outbox');
    expect(written).toHaveLength(1);
    expect(written[0]![0]).toMatch(/2026-12-23T01-02-03-004Z-[0-9a-f]{4}-demo@nami\.local\.txt$/);
    expect(written[0]![1]).toMatch(/^To: demo@nami.local\nSubject: Nami: your password reset code\n/);
    expect(written[0]![1]).toContain('730264');
    // No SMTP: everything goes to the outbox.
    const outboxOnly = new RoutingMailer(outbox, null);
    expect(outboxOnly.deliveryFor('juan@gmail.com')).toBe('outbox');
    expect(transports).toBe(1);
  });

  it('a failed SMTP send builds a new connection next time', async () => {
    let made = 0;
    let fail = true;
    const smtp = new SmtpMailer({ host: 'h', port: 587, secure: false, user: null, pass: null, from: 'a@b.c' }, async () => {
      made++;
      return {
        sendMail: async () => {
          if (fail) throw new Error('connection dropped');
        },
      };
    });
    await expect(smtp.send(codeEmail('verify', 'x@y.ph', '123987'))).rejects.toThrow(/dropped/);
    fail = false;
    await expect(smtp.send(codeEmail('verify', 'x@y.ph', '123987'))).resolves.toBe('email');
    expect(made).toBe(2);
  });
});
