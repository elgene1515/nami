import { DEFAULT_CATEGORIES, SCHEMA_VERSION, defaultCategoryId, devUserId } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DevAuth } from '../src/auth/verifier';
import { Device, TEST_SECRET, call, nextEmail, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

describe('health', () => {
  it('answers without sign-in and shows the dataset ID', async () => {
    const r = await call(server, 'GET', '/health');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(r.body.dataset_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.body.dataset_id).toBe(server.datasetId);
    expect(r.body.schema_version).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(4); // 2026-12-28: transactions.title and items (stage 5: cost_minor, spending_limits; stage 4: wallets.account_number)
  });

  it('unknown paths give 404 JSON', async () => {
    const r = await call(server, 'GET', '/nope');
    expect(r.status).toBe(404);
    expect(r.body.error).toBe('not_found');
  });

  it('allows the web app origin (CORS) and not others', async () => {
    const ok = await call(server, 'OPTIONS', '/sync/push', {
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST' },
    });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const other = await call(server, 'OPTIONS', '/sync/push', {
      headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('dev login', () => {
  it('creates the user with a fixed ID and the default categories', async () => {
    const email = nextEmail();
    const r = await call(server, 'POST', '/auth/dev-login', { body: { email: `  ${email.toUpperCase()} ` } });
    expect(r.status).toBe(200);
    expect(r.body.token_type).toBe('Bearer');
    expect(r.body.user.email).toBe(email);
    expect(r.body.user.id).toBe(devUserId(email));

    const d = new Device(server, { token: r.body.access_token, userId: r.body.user.id });
    const pulled = await d.pullAll();
    const cats = pulled.changes.filter((c) => c.entity === 'categories');
    expect(cats).toHaveLength(DEFAULT_CATEGORIES.length);
    expect(cats.map((c) => c.row.id).sort()).toEqual(
      DEFAULT_CATEGORIES.map((c) => defaultCategoryId(r.body.user.id, c.slug)).sort(),
    );
    expect(cats.map((c) => c.row.server_seq)).toEqual(DEFAULT_CATEGORIES.map((_, i) => i + 1));
  });

  it('signing in again gives the same user and no duplicate categories', async () => {
    const email = nextEmail();
    const a = await signIn(server, email);
    const b = await signIn(server, email);
    expect(b.userId).toBe(a.userId);
    const all = await new Device(server, b).pullAll();
    expect(all.changes).toHaveLength(DEFAULT_CATEGORIES.length);
  });

  it('refuses a bad email or body', async () => {
    expect((await call(server, 'POST', '/auth/dev-login', { body: { email: 'not-an-email' } })).status).toBe(400);
    expect((await call(server, 'POST', '/auth/dev-login', { body: { email: 'a@b.c', extra: 1 } })).status).toBe(400);
    expect((await call(server, 'POST', '/auth/dev-login', { rawBody: '{oops' })).status).toBe(400);
  });
});

describe('tokens', () => {
  it('protects /api and /sync', async () => {
    for (const path of ['/api/me', '/api/wallets', '/sync/pull']) {
      const r = await call(server, 'GET', path);
      expect(r.status, path).toBe(401);
      expect(r.body.error).toBe('unauthorized');
    }
    expect((await call(server, 'POST', '/sync/push', { body: {} })).status).toBe(401);
  });

  it('refuses a broken token, a token signed with another secret, and an unknown user', async () => {
    expect((await call(server, 'GET', '/api/me', { token: 'abc.def.ghi' })).status).toBe(401);
    const other = new DevAuth('another-secret-that-is-long-enough-0123456789', 30);
    const user = await signIn(server);
    const forged = (await other.issue(user.userId)).token;
    expect((await call(server, 'GET', '/api/me', { token: forged })).status).toBe(401);
    const ours = new DevAuth(TEST_SECRET, 30);
    const ghost = (await ours.issue(devUserId('nobody@nami.local'))).token;
    expect((await call(server, 'GET', '/api/me', { token: ghost })).status).toBe(401);
  });

  it('/api/me returns the signed-in user', async () => {
    const user = await signIn(server);
    const r = await call(server, 'GET', '/api/me', { token: user.token });
    expect(r.status).toBe(200);
    expect(r.body.user.id).toBe(user.userId);
    expect(r.body.dataset_id).toBe(server.datasetId);
  });
});
