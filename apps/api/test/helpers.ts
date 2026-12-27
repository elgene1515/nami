// Test helpers: the real Hono app on an in-memory PGlite. No port is opened and
// nothing is written to disk; app.request() calls the app inside this process.
import type { Context } from 'hono';
import type { RateLimit } from '../src/auth/limit';
import {
  SCHEMA_VERSION,
  buildCreate,
  newId,
  nowIso,
  type Entity,
  type ErrorBody,
  type MutationBody,
  type PullResponse,
  type PushResponse,
  type PushResult,
  type ServerRow,
} from '@nami/shared';
import { expect } from 'vitest';
import { createApp, type App } from '../src/app';
import { DevAuth } from '../src/auth/verifier';
import { openDatabase, type Db } from '../src/db/client';
import { readDatasetId } from '../src/sync/devices';
import type { Mailer, MailMessage } from '../src/mail/mailer';
import { isMadeUpAddress } from '../src/mail/mailer';

export const TEST_SECRET = 'test-only-secret-not-used-anywhere-else-0123456789';

/** Keeps every email in memory (nothing is written or sent); `fail` makes the next sends fail. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  fail = false;
  smtp = false;

  deliveryFor(to: string) {
    return this.smtp && !isMadeUpAddress(to) ? ('email' as const) : ('outbox' as const);
  }

  async send(m: MailMessage) {
    if (this.fail) throw new Error('test: the mail server is down');
    this.sent.push(m);
    return this.deliveryFor(m.to);
  }

  /** The 6-digit code in the newest email to this address. */
  codeFor(to: string): string {
    const mail = [...this.sent].reverse().find((m) => m.to === to);
    const code = mail ? /\b(\d{6})\b/.exec(mail.text)?.[1] : undefined;
    if (!code) throw new Error(`test: no code was emailed to ${to}`);
    return code;
  }
}

/** A clock the tests move forward (codes expire, locks run out). */
export class TestClock {
  private t = Date.parse('2026-12-23T01:00:00.000Z');
  now = (): Date => new Date(this.t);
  advance(minutes: number): void {
    this.t += minutes * 60_000;
  }
}

export interface TestServer {
  app: App;
  db: Db;
  datasetId: string;
  mail: MemoryMailer;
  clock: TestClock;
  close(): Promise<void>;
}

export async function startTestServer(
  opts: { devLoginCode?: string; devLoginEnabled?: boolean; authRateLimit?: RateLimit; isThisPc?: (c: Context) => boolean } = {},
): Promise<TestServer> {
  const database = await openDatabase(null);
  const datasetId = await readDatasetId(database.db);
  const mail = new MemoryMailer();
  const clock = new TestClock();
  const app = createApp({
    db: database.db,
    auth: new DevAuth(TEST_SECRET, 30),
    datasetId,
    minSchemaVersion: 1,
    corsOrigins: ['http://localhost:5173'],
    mailer: mail,
    now: clock.now,
    // The tests keep the dev sign-in (the apps no longer show it).
    devLoginEnabled: opts.devLoginEnabled ?? true,
    devLoginCode: opts.devLoginCode ?? null,
    // Off unless a test asks: the account tests make many /auth calls from one "device".
    authRateLimit: opts.authRateLimit ?? null,
    // Not set: every request counts as another device than the PC (the code window applies).
    isThisPc: opts.isThisPc,
  });
  return { app, db: database.db, datasetId, mail, clock, close: database.close };
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export async function call<T = any>(
  server: TestServer,
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
): Promise<Reply<T>> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.rawBody !== undefined) body = opts.rawBody;
  else if (opts.body !== undefined) body = JSON.stringify(opts.body);
  if (body !== undefined && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await server.app.request(path, { method, headers, body });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* keep text */
  }
  return { status: res.status, body: parsed as T, headers: res.headers };
}

let emailCounter = 0;
/** A fresh made-up user for each test, so tests never share data. */
export function nextEmail(prefix = 'demo'): string {
  emailCounter += 1;
  return `${prefix}${emailCounter}@nami.local`;
}

export interface SignedIn {
  token: string;
  userId: string;
}

export async function signIn(server: TestServer, email = nextEmail()): Promise<SignedIn> {
  const r = await call(server, 'POST', '/auth/dev-login', { body: { email } });
  expect(r.status).toBe(200);
  return { token: r.body.access_token, userId: r.body.user.id };
}

/** A simulated device (phone or web) of one user. */
export class Device {
  readonly id: string;

  constructor(
    readonly server: TestServer,
    readonly user: SignedIn,
    readonly platform: 'android' | 'ios' | 'web' = 'android',
    id: string = newId(),
  ) {
    this.id = id;
  }

  push(mutations: MutationBody[], extra: Record<string, unknown> = {}): Promise<Reply<PushResponse & Partial<ErrorBody>>> {
    return call(this.server, 'POST', '/sync/push', {
      token: this.user.token,
      body: {
        device_id: this.id,
        platform: this.platform,
        dataset_id: this.server.datasetId,
        schema_version: SCHEMA_VERSION,
        mutations,
        ...extra,
      },
    });
  }

  /** Pushes and expects 200; returns the results in order. */
  async pushOk(...mutations: MutationBody[]): Promise<PushResult[]> {
    const r = await this.push(mutations);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.results).toHaveLength(mutations.length);
    return r.body.results;
  }

  /** Pushes one mutation and returns its result. */
  async pushOne(m: MutationBody): Promise<PushResult> {
    return (await this.pushOk(m))[0]!;
  }

  pull(cursor = 0, limit?: number, extra: Record<string, string> = {}): Promise<Reply<PullResponse & Partial<ErrorBody>>> {
    const q = new URLSearchParams({
      cursor: String(cursor),
      device_id: this.id,
      platform: this.platform,
      dataset_id: this.server.datasetId,
      schema_version: String(SCHEMA_VERSION),
      ...(limit ? { limit: String(limit) } : {}),
      ...extra,
    });
    return call(this.server, 'GET', `/sync/pull?${q}`, { token: this.user.token });
  }

  /** Pulls every page from `cursor` and returns all changes in order. */
  async pullAll(cursor = 0, limit?: number): Promise<{ changes: PullResponse['changes']; cursor: number; pages: number }> {
    const changes: PullResponse['changes'] = [];
    let pages = 0;
    for (;;) {
      const r = await this.pull(cursor, limit);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      pages += 1;
      changes.push(...r.body.changes);
      cursor = r.body.cursor;
      if (!r.body.has_more) return { changes, cursor, pages };
      if (pages > 1000) throw new Error('pull did not end');
    }
  }

  get(path: string): Promise<Reply> {
    return call(this.server, 'GET', path, { token: this.user.token });
  }
}

// ---- made-up rows ---------------------------------------------------------

const base = (userId: string) => {
  const at = nowIso();
  return { id: newId(), user_id: userId, created_at: at, updated_at: at, deleted_at: null };
};

export const rows = {
  wallet: (userId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    name: 'Cash',
    kind: 'cash',
    currency_code: 'PHP',
    opening_balance_minor: 0,
    icon: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    ...o,
  }),
  category: (userId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    name: 'Snacks',
    kind: 'expense',
    icon: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    ...o,
  }),
  transaction: (userId: string, walletId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    kind: 'expense',
    wallet_id: walletId,
    to_wallet_id: null,
    category_id: null,
    amount_minor: 10000,
    occurred_on: '2026-12-21',
    note: null,
    ...o,
  }),
  stash: (userId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    name: 'Emergency fund',
    currency_code: 'PHP',
    target_minor: null,
    target_on: null,
    note: null,
    icon: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    ...o,
  }),
  stashMovement: (userId: string, stashId: string, walletId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    stash_id: stashId,
    wallet_id: walletId,
    kind: 'allocate',
    amount_minor: 5000,
    occurred_on: '2026-12-21',
    note: null,
    ...o,
  }),
  loan: (userId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    direction: 'lent',
    counterparty_name: 'Neighbor',
    principal_minor: 500000,
    currency_code: 'PHP',
    wallet_id: null,
    started_on: '2026-12-20',
    due_on: null,
    terms_note: null,
    archived_at: null,
    ...o,
  }),
  loanEntry: (userId: string, loanId: string, o: Record<string, unknown> = {}) => ({
    ...base(userId),
    loan_id: loanId,
    kind: 'payment',
    amount_minor: 100000,
    wallet_id: null,
    occurred_on: '2026-12-21',
    note: null,
    ...o,
  }),
};

/** Creates a row through a push and returns the server's copy. */
export async function create(device: Device, entity: Entity, row: Record<string, unknown> & { id: string }): Promise<ServerRow> {
  const r = await device.pushOne(buildCreate(entity, row));
  expect(r.status, JSON.stringify(r)).toBe('applied');
  return r.row!;
}

export const later = (minutes = 1) => new Date(Date.now() + minutes * 60_000).toISOString();
