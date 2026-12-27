// Fixes from Garp's stage 1 review (docs/reviews/garp-stage1.md). Each test
// fails on the code before the fix. In-memory PGlite only.
import { MAX_MINOR, SCHEMA_VERSION, buildCreate, buildDelete, newId, type MutationBody } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { total } from '../src/routes/read';
import { Device, call, create, later, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

async function device() {
  const user = await signIn(server);
  return { d: new Device(server, user), u: user.userId };
}

describe('M1: values PostgreSQL would refuse are rejected one by one, never a 500', () => {
  it('a rolled-over date between two good changes: applied, rejected, applied', async () => {
    const { d, u } = await device();
    const bad = buildCreate('wallets', rows.wallet(u, { name: 'Bad', updated_at: '2026-02-30T00:00:00Z' }));
    const res = await d.push([buildCreate('wallets', rows.wallet(u, { name: 'A' })), bad, buildCreate('wallets', rows.wallet(u, { name: 'B' }))]);
    expect(res.status).toBe(200);
    expect(res.body.results.map((r) => r.status)).toEqual(['applied', 'rejected', 'applied']);
    expect(res.body.results[1]).toMatchObject({ reason: 'validation', message: expect.stringContaining('updated_at') });
  });

  it('year 0000, a NUL in a note and a broken character in a name are rejected', async () => {
    const { d, u } = await device();
    const w = await create(d, 'wallets', rows.wallet(u));
    const results = await d.pushOk(
      buildCreate('wallets', rows.wallet(u, { created_at: '0000-01-01T00:00:00Z' })),
      buildCreate('transactions', rows.transaction(u, w.id, { note: 'pasted\u0000text' })),
      buildCreate('wallets', rows.wallet(u, { name: 'Cash \uD800' })),
      buildCreate('wallets', rows.wallet(u, { name: 'GCash 😀' })),
    );
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected', 'applied']);
  });

  it('dev sign-in refuses a NUL in the email or name', async () => {
    const r = await call(server, 'POST', '/auth/dev-login', { body: { email: 'a\u0000b@nami.local' } });
    expect(r.status).toBe(400);
    const r2 = await call(server, 'POST', '/auth/dev-login', { body: { email: 'ok@nami.local', display_name: 'x\u0000' } });
    expect(r2.status).toBe(400);
  });
});

describe('S1: a database error in one change rejects only that change', () => {
  it('rejected and logged; the others applied; a retry gets the same answers', async () => {
    const own = await startTestServer();
    try {
      // A rule the shared contract does not know (like a future CHECK).
      await own.db.execute(sql`ALTER TABLE wallets ADD CONSTRAINT test_no_boom CHECK (name <> 'boom')`);
      const user = await signIn(own);
      const d = new Device(own, user);
      const u = user.userId;
      const batch: MutationBody[] = [
        buildCreate('wallets', rows.wallet(u, { name: 'A' })),
        buildCreate('wallets', rows.wallet(u, { name: 'boom' })),
        buildCreate('wallets', rows.wallet(u, { name: 'B' })),
      ];
      const first = await d.push(batch);
      expect(first.status).toBe(200);
      expect(first.body.results.map((r) => r.status)).toEqual(['applied', 'rejected', 'applied']);
      expect(first.body.results[1]).toMatchObject({ reason: 'validation', message: expect.stringContaining('database refused') });

      const again = await d.pushOk(...batch);
      expect(again.map((r) => [r.status, r.replayed])).toEqual([
        ['applied', true],
        ['rejected', true],
        ['applied', true],
      ]);
      expect(again[1]!.message).toBe(first.body.results[1]!.message);
      const wallets = (await d.get('/api/wallets')).body.wallets as Array<{ name: string }>;
      expect(wallets.map((w) => w.name).sort()).toEqual(['A', 'B']);
    } finally {
      await own.close();
    }
  });
});

describe('S2: deleting a parent that still has live children is a conflict', () => {
  const cases = [
    {
      parent: 'wallets',
      make: async (d: Device, u: string) => create(d, 'wallets', rows.wallet(u)),
      child: (u: string, p: string) => buildCreate('transactions', rows.transaction(u, p)),
    },
    {
      parent: 'categories',
      make: async (d: Device, u: string) => create(d, 'categories', rows.category(u, { kind: 'expense' })),
      child: (u: string, p: string, w: string) => buildCreate('transactions', rows.transaction(u, w, { kind: 'expense', category_id: p })),
    },
    {
      parent: 'stashes',
      make: async (d: Device, u: string) => create(d, 'stashes', rows.stash(u)),
      child: (u: string, p: string, w: string) => buildCreate('stash_movements', rows.stashMovement(u, p, w)),
    },
    {
      parent: 'loans',
      make: async (d: Device, u: string) => create(d, 'loans', rows.loan(u, { wallet_id: null })),
      child: (u: string, p: string) => buildCreate('loan_entries', rows.loanEntry(u, p, { kind: 'charge', wallet_id: null })),
    },
  ] as const;

  for (const c of cases) {
    it(`${c.parent}: not deleted while a child added on another device is live; deleted after it`, async () => {
      const user = await signIn(server);
      const phoneA = new Device(server, user);
      const phoneB = new Device(server, user);
      const u = user.userId;
      const wallet = await create(phoneA, 'wallets', rows.wallet(u, { name: 'Holder' }));
      const parent = await c.make(phoneA, u);
      // Phone B adds a child; phone A never saw it and deletes the parent.
      const child = c.child(u, parent.id, wallet.id);
      expect((await phoneB.pushOne(child)).status).toBe('applied');
      const del = await phoneA.pushOne(buildDelete(c.parent, parent, later()));
      expect(del).toMatchObject({ status: 'conflict', reason: 'has_children', fields: [], message: expect.stringContaining('Not deleted') });
      expect(del.row?.deleted_at).toBeNull();

      // Deleting the child first, then the parent, in one push: both applied (03-sync.md, section 12).
      const [childRow] = (await phoneA.pullAll()).changes.filter((x) => x.row.id === child.id).map((x) => x.row);
      const both = await phoneA.pushOk(buildDelete(child.entity, childRow!, later(2)), buildDelete(c.parent, del.row!, later(2)));
      expect(both.map((r) => r.status)).toEqual(['applied', 'applied']);
    });
  }

  it('a delete of a wallet with only deleted children is applied', async () => {
    const { d, u } = await device();
    const w = await create(d, 'wallets', rows.wallet(u));
    const t = await create(d, 'transactions', rows.transaction(u, w.id));
    expect((await d.pushOne(buildDelete('transactions', t, later()))).status).toBe('applied');
    expect((await d.pushOne(buildDelete('wallets', w, later(2)))).status).toBe('applied');
  });
});

describe('S3: totals past the safe-integer range give a clear error, not a rounded number', () => {
  it('opening balance MAX_MINOR plus an income of 2: /api/wallets answers 422 total_too_large', async () => {
    const { d, u } = await device();
    const w = await create(d, 'wallets', rows.wallet(u, { opening_balance_minor: MAX_MINOR }));
    await create(d, 'transactions', rows.transaction(u, w.id, { kind: 'income', amount_minor: 2 }));
    const r = await d.get('/api/wallets');
    expect(r.status).toBe(422);
    expect(r.body.error).toBe('total_too_large');
  });

  it('total() takes only exact whole numbers', () => {
    expect(total(null)).toBe(0);
    expect(total('-1500')).toBe(-1500);
    expect(total(12n)).toBe(12);
    expect(() => total(2n ** 53n)).toThrow(/too large/);
    expect(() => total('9007199254740993')).toThrow(/too large/);
  });
});

describe('S4: a sign-in code when the API is reachable from other devices', () => {
  it('health says so; sign-in needs the right code', async () => {
    const own = await startTestServer({ devLoginCode: 'open-sesame-42' });
    try {
      expect((await call(own, 'GET', '/health')).body.dev_login_code_required).toBe(true);
      const none = await call(own, 'POST', '/auth/dev-login', { body: { email: 'a@nami.local' } });
      expect(none).toMatchObject({ status: 401, body: { error: 'unauthorized', message: expect.stringContaining('needs the sign-in code') } });
      const wrong = await call(own, 'POST', '/auth/dev-login', { body: { email: 'a@nami.local', code: 'open-sesame-43' } });
      expect(wrong).toMatchObject({ status: 401, body: { message: expect.stringContaining('wrong') } });
      const right = await call(own, 'POST', '/auth/dev-login', { body: { email: 'a@nami.local', code: 'open-sesame-42' } });
      expect(right.status).toBe(200);
    } finally {
      await own.close();
    }
    expect((await call(server, 'GET', '/health')).body.dev_login_code_required).toBe(false);
  });
});

describe('nits', () => {
  it('N5: the trigger function has a fixed search path', async () => {
    const r = await server.db.execute(sql`SELECT proconfig FROM pg_proc WHERE proname = 'nami_stamp_row'`);
    expect((r.rows[0] as { proconfig: string[] | null }).proconfig).toEqual(['search_path=public, pg_temp']);
  });

  it('N7: an app newer than the server gets a clear whole-request error (push and pull)', async () => {
    const { d } = await device();
    const push = await d.push([], { schema_version: SCHEMA_VERSION + 1 });
    expect(push).toMatchObject({ status: 409, body: { error: 'server_too_old' } });
    const pull = await d.pull(0, undefined, { schema_version: String(SCHEMA_VERSION + 1) });
    expect(pull).toMatchObject({ status: 409, body: { error: 'server_too_old' } });
  });

  it("N9: lists addressed by ID never show another user's rows", async () => {
    const a = await device();
    const b = await device();
    const w = await create(a.d, 'wallets', rows.wallet(a.u));
    const stash = await create(a.d, 'stashes', rows.stash(a.u));
    await create(a.d, 'stash_movements', rows.stashMovement(a.u, stash.id, w.id));
    const loan = await create(a.d, 'loans', rows.loan(a.u, { wallet_id: null }));
    await create(a.d, 'loan_entries', rows.loanEntry(a.u, loan.id, { kind: 'charge', wallet_id: null }));

    expect((await a.d.get(`/api/stashes/${stash.id}/movements`)).body.movements).toHaveLength(1);
    expect((await a.d.get(`/api/loans/${loan.id}/entries`)).body.entries).toHaveLength(1);
    expect((await b.d.get(`/api/stashes/${stash.id}/movements`)).body.movements).toEqual([]);
    expect((await b.d.get(`/api/loans/${loan.id}/entries`)).body.entries).toEqual([]);
  });

  it('N3: another user\'s row is still answered "forbidden" (owner-only row locks)', async () => {
    const a = await device();
    const b = await device();
    const w = await create(a.d, 'wallets', rows.wallet(a.u));
    const r = await b.d.pushOne(buildDelete('wallets', { ...w, user_id: b.u }, later()));
    expect(r).toMatchObject({ status: 'rejected', reason: 'forbidden', row: null });
    expect(newId()).not.toBe(w.id);
  });
});
