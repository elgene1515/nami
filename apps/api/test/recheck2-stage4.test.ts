// Garp's stage 4 "Re-check 2" (docs/reviews/garp-stage4.md): RN2, web pages
// of other sites get nothing from the API (not even a share of the /auth
// limit), and bodies must say they are JSON; RN3, the confirm step confirms
// only the sign-up it checked. In-memory PGlite and an in-memory mailer only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confirmSignUp } from '../src/auth/accounts';
import { loadUserByEmail } from '../src/auth/users';
import { DevAuth } from '../src/auth/verifier';
import { ApiError } from '../src/errors';
import { sql } from 'drizzle-orm';
import { TEST_SECRET, call, nextEmail, startTestServer, type TestServer } from './helpers';

const WEB_APP = 'http://localhost:5173'; // in the test server's CORS list
const PAGE = 'https://example.com';
const OWNER = 'Secret1234';
const OTHER = 'Intruder987';
const details = (email: string, password: string) => ({ email, password, first_name: 'Rosa', last_name: 'Reyes', birth_date: '1992-03-04' });

let s: TestServer;
beforeAll(async () => {
  // A small /auth limit, shared by every caller here (the tests have no socket, like every caller on the PC's loopback).
  s = await startTestServer({ authRateLimit: { max: 3, windowMinutes: 10 } });
});
afterAll(async () => {
  await s.close();
});

/** A POST as a browser page sends it: the page's Origin, and the content type it chose. */
const fromPage = (path: string, origin: string, body: unknown, contentType = 'text/plain;charset=UTF-8') =>
  call(s, 'POST', path, { rawBody: JSON.stringify(body), headers: { Origin: origin, 'Content-Type': contentType } });

describe('RN2: web pages of other sites', () => {
  it('get 403 everywhere, before the /auth limit, so they use up none of it', async () => {
    const email = nextEmail('rn2');
    // Far more than the limit of 3, as a "simple" POST that needs no preflight.
    for (let i = 0; i < 6; i++) {
      const r = await fromPage('/auth/forgot', PAGE, { email });
      expect([r.status, r.body.error]).toEqual([403, 'forbidden_origin']);
    }
    for (const origin of ['null', 'http://localhost:3000', `${WEB_APP}.example.com`]) {
      expect((await fromPage('/auth/login', origin, { identifier: email, password: 'x' })).status, origin).toBe(403);
    }
    expect((await call(s, 'GET', '/health', { headers: { Origin: PAGE } })).status).toBe(403);
    // The web app and the phone (no Origin) still have the whole limit.
    expect((await fromPage('/auth/forgot', WEB_APP, { email }, 'application/json')).status).toBe(200);
    s.clock.advance(1.1);
    expect((await call(s, 'POST', '/auth/forgot', { body: { email } })).status).toBe(200);
    expect((await call(s, 'GET', '/health')).status).toBe(200);
  });

  it('plain GETs without an Origin (an image a page loads from the API) do not count against the /auth limit', async () => {
    s.clock.advance(11); // a fresh /auth window
    const email = nextEmail('rn2g');
    for (let i = 0; i < 6; i++) expect((await call(s, 'GET', `/auth/forgot?i=${i}`)).status).toBe(404);
    expect((await call(s, 'POST', '/auth/forgot', { body: { email } })).status).toBe(200);
  });

  it('the CORS answer for the web app is unchanged', async () => {
    const ok = await call(s, 'OPTIONS', '/auth/forgot', { headers: { Origin: WEB_APP, 'Access-Control-Request-Method': 'POST' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe(WEB_APP);
    const page = await call(s, 'OPTIONS', '/auth/forgot', { headers: { Origin: PAGE, 'Access-Control-Request-Method': 'POST' } });
    expect([page.status, page.headers.get('access-control-allow-origin')]).toEqual([403, null]);
  });
});

describe('RN2: a body must say it is JSON', () => {
  it('refuses text/plain and a missing type, accepts application/json with a charset', async () => {
    s.clock.advance(11); // a fresh /auth window
    const email = nextEmail('rn2j');
    const plain = await call(s, 'POST', '/auth/forgot', { rawBody: JSON.stringify({ email }), headers: { 'Content-Type': 'text/plain' } });
    expect([plain.status, plain.body.error, plain.body.message]).toEqual([400, 'bad_request', 'Send the body as JSON (Content-Type: application/json)']);
    const none = await s.app.request('/auth/forgot', { method: 'POST', body: new Blob([JSON.stringify({ email })]) });
    expect(none.status).toBe(400);
    const charset = await call(s, 'POST', '/auth/forgot', { body: { email }, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    expect(charset.status).toBe(200);
  });

  it('both apps send it with every body', () => {
    const root = join(__dirname, '..', '..');
    for (const file of ['web/src/api/client.ts', 'mobile/src/sync/api.ts']) {
      expect(readFileSync(join(root, file), 'utf8'), file).toMatch(/if \(body !== undefined\) headers\['Content-Type'\] = 'application\/json';/);
    }
  });
});

describe('RN3: the confirm step confirms only the sign-up it checked', () => {
  it('verifyEmail confirms with the hash its password check used, never a hash read again', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'auth', 'accounts.ts'), 'utf8');
    const verify = src.slice(src.indexOf('export async function verifyEmail'), src.indexOf('export async function confirmSignUp'));
    expect(verify).toContain('await checkUserPassword(deps, user, input.password, wrongSignUpPassword);');
    expect(verify).toContain('confirmSignUp(deps, user.id, user.password_hash)');
    // `user` is loaded once, before the code and the password are checked.
    expect(verify.match(/loadUser\w*\(/g)).toEqual(['loadUserByEmail(']);
  });

  it('a sign-up that replaced it in between is not confirmed, and the answer is code_expired', async () => {
    s.clock.advance(11);
    const deps = { db: s.db, auth: new DevAuth(TEST_SECRET, 30), mailer: s.mail, now: s.clock.now };
    const email = nextEmail('rn3');
    expect((await call(s, 'POST', '/auth/register', { body: details(email, OWNER) })).status).toBe(201);
    const checked = (await loadUserByEmail(s.db, email))!; // what verifyEmail checked the password against

    // Someone else signs up again with the email after the owner's code was used, before the confirm.
    // (Stage 5: a used code no longer holds the sign-up, so another device may replace it.)
    await s.db.execute(sql`UPDATE auth_codes SET used_at = ${s.clock.now().toISOString()} WHERE user_id = ${checked.id} AND purpose = 'verify'`);
    s.clock.advance(1.1);
    expect((await call(s, 'POST', '/auth/register', { body: details(email, OTHER) })).status).toBe(201);

    const late = await confirmSignUp(deps, checked.id, checked.password_hash!).catch((e: unknown) => e);
    expect(late).toBeInstanceOf(ApiError);
    expect((late as ApiError).code).toBe('code_expired');
    // Not confirmed: neither password signs in.
    for (const password of [OWNER, OTHER]) {
      const r = await call(s, 'POST', '/auth/login', { body: { identifier: email, password } });
      expect(r.body.error, password).not.toBeUndefined();
      expect(r.status, password).not.toBe(200);
    }

    // The sign-up that is really there can be confirmed, once.
    const now = (await loadUserByEmail(s.db, email))!;
    const done = await confirmSignUp(deps, now.id, now.password_hash!);
    expect(done.email_verified_at).not.toBeNull();
    const again = await confirmSignUp(deps, now.id, now.password_hash!).catch((e: unknown) => e);
    expect((again as ApiError).code).toBe('code_expired');
  });
});
