// The API client with a fake fetch: what it sends and how it reacts.
import { SCHEMA_VERSION, buildCreate, newId, type PushResult } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { ApiRequestError, NamiApi, type FetchLike } from '../src/api/client';
import { SessionStore, memoryStore } from '../src/api/session';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: any;
}

function fake(answers: Array<(c: Call) => { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call: Call = {
      url,
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const next = answers.shift();
    if (!next) throw new Error(`unexpected call ${call.method} ${url}`);
    const a = next(call);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetch, calls };
}

const USER = { id: newId(), email: 'demo@nami.local', display_name: null };
const DATASET = newId();

function signedIn() {
  const store = memoryStore();
  const session = new SessionStore(store);
  session.save({ token: 'tok', user: USER, datasetId: DATASET });
  return { store, session };
}

describe('NamiApi', () => {
  it('dev login stores token, user and dataset', async () => {
    const store = memoryStore();
    const session = new SessionStore(store);
    const { fetch, calls } = fake([
      () => ({ status: 200, body: { access_token: 'abc', token_type: 'Bearer', expires_in: 1, user: USER } }),
      () => ({ status: 200, body: { user: USER, dataset_id: DATASET } }),
    ]);
    const api = new NamiApi({ baseUrl: 'http://api.test/', session, fetch });
    const s = await api.devLogin('demo@nami.local');
    expect(s).toEqual({ token: 'abc', user: USER, datasetId: DATASET });
    expect(calls[0]).toMatchObject({ url: 'http://api.test/auth/dev-login', method: 'POST', body: { email: 'demo@nami.local' } });
    expect(calls[0]!.headers.Authorization).toBeUndefined();
    expect(calls[1]!.headers.Authorization).toBe('Bearer abc');
    expect(session.load()).toEqual(s);
  });

  it('dev login sends the sign-in code when one is given', async () => {
    const session = new SessionStore(memoryStore());
    const { fetch, calls } = fake([
      () => ({ status: 200, body: { access_token: 'abc', token_type: 'Bearer', expires_in: 1, user: USER } }),
      () => ({ status: 200, body: { user: USER, dataset_id: DATASET } }),
    ]);
    await new NamiApi({ baseUrl: 'http://api.test', session, fetch }).devLogin('demo@nami.local', { code: 'open-sesame-42' });
    expect(calls[0]!.body).toEqual({ email: 'demo@nami.local', code: 'open-sesame-42' });
  });

  it('a sign-in whose /api/me fails leaves no half session behind', async () => {
    const session = new SessionStore(memoryStore());
    const { fetch } = fake([
      () => ({ status: 200, body: { access_token: 'abc', token_type: 'Bearer', expires_in: 1, user: USER } }),
      () => ({ status: 503, body: { error: 'unavailable', message: 'Try again.' } }),
    ]);
    const api = new NamiApi({ baseUrl: 'http://api.test', session, fetch });
    await expect(api.devLogin('demo@nami.local')).rejects.toMatchObject({ status: 503 });
    expect(session.load()).toBeNull();
  });

  it('push sends this browser as a web device, with dataset and sync version', async () => {
    const { session } = signedIn();
    const result: PushResult = { mutation_id: 'm', status: 'applied', row: null };
    const { fetch, calls } = fake([() => ({ status: 200, body: { server_time: '', dataset_id: DATASET, results: [result] } })]);
    const api = new NamiApi({ baseUrl: 'http://api.test', session, fetch });
    const m = buildCreate('wallets', { id: newId(), user_id: USER.id });
    expect(await api.push([m])).toEqual([result]);
    expect(calls[0]!.url).toBe('http://api.test/sync/push');
    expect(calls[0]!.body).toEqual({
      device_id: session.deviceId(USER.id),
      platform: 'web',
      dataset_id: DATASET,
      schema_version: SCHEMA_VERSION,
      mutations: [m],
    });
  });

  it('a device ID of another user: new device ID, one retry', async () => {
    const { session } = signedIn();
    const old = session.deviceId(USER.id);
    const { fetch, calls } = fake([
      () => ({ status: 403, body: { error: 'forbidden_device', message: 'no' } }),
      () => ({ status: 200, body: { server_time: '', dataset_id: DATASET, results: [] } }),
    ]);
    const api = new NamiApi({ baseUrl: 'http://api.test', session, fetch });
    await api.push([]);
    expect(calls[1]!.body.device_id).not.toBe(old);
    expect(session.deviceId(USER.id)).toBe(calls[1]!.body.device_id);
  });

  it('401 signs out; 409 dataset_changed signs out with its own reason', async () => {
    for (const [status, body, reason] of [
      [401, { error: 'unauthorized', message: 'Please sign in again.' }, 'expired'],
      [409, { error: 'dataset_changed', message: 'reset' }, 'dataset_changed'],
    ] as const) {
      const { session } = signedIn();
      const reasons: string[] = [];
      const { fetch } = fake([() => ({ status, body })]);
      const api = new NamiApi({ baseUrl: 'http://api.test', session, fetch, onSignedOut: (r) => reasons.push(r) });
      await expect(api.wallets()).rejects.toMatchObject({ status, code: body.error });
      expect(session.load()).toBeNull();
      expect(reasons).toEqual([reason]);
    }
  });

  it('other errors keep the session and carry the server message', async () => {
    const { session } = signedIn();
    const { fetch } = fake([() => ({ status: 400, body: { error: 'bad_request', message: 'limit must be 1 to 1000', details: ['x'] } })]);
    const api = new NamiApi({ baseUrl: 'http://api.test', session, fetch });
    const err = await api.transactions({ limit: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ status: 400, code: 'bad_request', message: 'limit must be 1 to 1000', details: ['x'] });
    expect(session.load()).not.toBeNull();
  });

  it('builds list queries and leaves out empty filters', async () => {
    const { session } = signedIn();
    const { fetch, calls } = fake([() => ({ status: 200, body: { transactions: [] } })]);
    const api = new NamiApi({ baseUrl: 'http://api.test', session, fetch });
    await api.transactions({ wallet_id: 'w', kind: undefined, from: '2026-12-01', to: '' });
    expect(calls[0]!.url).toBe('http://api.test/api/transactions?wallet_id=w&from=2026-12-01');
  });

  it('a network failure says plainly that NAMI cannot be reached, without the server address (final look)', async () => {
    const { session } = signedIn();
    const api = new NamiApi({
      baseUrl: 'http://api.test',
      session,
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const err = (await api.health().then(
      () => null,
      (e: unknown) => e,
    )) as { code: string; message: string };
    expect(err.code).toBe('network');
    expect(err.message).toBe("Can't reach NAMI right now. Check your connection and try again.");
    expect(err.message).not.toContain('http://api.test');
  });
});

describe('SessionStore', () => {
  it('keeps one device ID per user on this browser, also after sign-out', () => {
    const store = memoryStore();
    const s = new SessionStore(store);
    const a = s.deviceId('user-a');
    expect(s.deviceId('user-a')).toBe(a);
    expect(s.deviceId('user-b')).not.toBe(a);
    s.save({ token: 't', user: USER, datasetId: null });
    s.clear();
    expect(s.load()).toBeNull();
    expect(s.deviceId('user-a')).toBe(a);
  });

  it('ignores a damaged stored user', () => {
    const store = memoryStore();
    store.setItem('nami.token', 't');
    store.setItem('nami.user', '{oops');
    expect(new SessionStore(store).load()).toBeNull();
  });
});
