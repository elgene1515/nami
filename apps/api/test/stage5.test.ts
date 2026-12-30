// Stage 5 on the API: the optional cost (fee) of a transaction in the
// balance views and the summary, spending limits, stash delete with its
// movements, paging through the transactions, the oldest app version still
// served, the sign-up replacement rule (option A) and migration 0006 on
// stage-4 data. In-memory PGlite only: no port, no email, no files.
import { PGlite } from '@electric-sql/pglite';
import {
  MAX_MINOR,
  OLDEST_SAFE_SCHEMA_VERSION,
  SCHEMA_VERSION,
  buildCreate,
  buildDelete,
  buildUpdate,
  limitsProgress,
  newId,
  walletSummaries,
  type LedgerInput,
  type ServerRow,
} from '@nami/shared';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { MIGRATIONS_DIR } from '../src/db/client';
import * as schema from '../src/db/schema';
import { withAddedFieldDefaults } from '../src/sync/push';
import { Device, call, create, nextEmail, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

async function newDevice() {
  const user = await signIn(server);
  return { d: new Device(server, user), u: user.userId };
}

describe('the cost of a transaction', () => {
  it('balances: expense -(amount + cost), income +amount - cost, transfer -(amount + cost) from, +amount to; the same as the shared ledger', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u, { opening_balance_minor: 100000 }));
    const bank = await create(d, 'wallets', rows.wallet(u, { name: 'Bank', kind: 'bank', opening_balance_minor: 50000 }));
    const txs = [
      await create(d, 'transactions', rows.transaction(u, cash.id, { kind: 'expense', amount_minor: 1000, cost_minor: 10 })),
      await create(d, 'transactions', rows.transaction(u, cash.id, { kind: 'income', amount_minor: 5000, cost_minor: 20 })),
      await create(d, 'transactions', rows.transaction(u, cash.id, { kind: 'transfer', to_wallet_id: bank.id, amount_minor: 2000, cost_minor: 5 })),
      // No cost given: 0.
      await create(d, 'transactions', rows.transaction(u, bank.id, { kind: 'expense', amount_minor: 300 })),
    ];
    expect(txs[3]!.cost_minor).toBe(0);
    const wallets = (await d.get('/api/wallets')).body.wallets as Array<{ id: string; balance_minor: number }>;
    const byId = new Map(wallets.map((w) => [w.id, w.balance_minor]));
    expect(byId.get(cash.id)).toBe(100000 - 1010 + 4980 - 2005);
    expect(byId.get(bank.id)).toBe(50000 + 2000 - 300);

    const input: LedgerInput = {
      wallets: [cash, bank] as never,
      transactions: txs as never,
      loans: [],
      loan_entries: [],
      stashes: [],
      stash_movements: [],
    };
    for (const s of walletSummaries(input)) expect(byId.get(s.wallet_id)).toBe(s.balance_minor);
  });

  it('changing or deleting the cost moves the balance back', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u, { opening_balance_minor: 10000 }));
    const tx = await create(d, 'transactions', rows.transaction(u, cash.id, { amount_minor: 1000, cost_minor: 50 }));
    const balance = async () => ((await d.get('/api/wallets')).body.wallets[0] as { balance_minor: number }).balance_minor;
    expect(await balance()).toBe(8950);
    const up = buildUpdate('transactions', tx, { cost_minor: 0 }, new Date().toISOString());
    expect((await d.pushOne(up!)).status).toBe('applied');
    expect(await balance()).toBe(9000);
  });

  it('a cost below 0, or an amount plus cost past the money cap, is refused', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u));
    const negative = await d.pushOne(buildCreate('transactions', rows.transaction(u, cash.id, { cost_minor: -1 })));
    expect(negative.status).toBe('rejected');
    const tooMuch = await d.pushOne(buildCreate('transactions', rows.transaction(u, cash.id, { amount_minor: MAX_MINOR, cost_minor: 1 })));
    expect(tooMuch.status).toBe('rejected');
    const fine = await d.pushOne(buildCreate('transactions', rows.transaction(u, cash.id, { amount_minor: MAX_MINOR - 1, cost_minor: 1 })));
    expect(fine.status).toBe('applied');
  });

  it('the summary has one cost row per month (transfers too); income and expense rows are the amounts', async () => {
    const { d, u } = await newDevice();
    const a = await create(d, 'wallets', rows.wallet(u));
    const b = await create(d, 'wallets', rows.wallet(u, { name: 'B' }));
    await create(d, 'transactions', rows.transaction(u, a.id, { amount_minor: 1000, cost_minor: 10, occurred_on: '2026-11-05' }));
    await create(d, 'transactions', rows.transaction(u, a.id, { kind: 'income', amount_minor: 4000, cost_minor: 40, occurred_on: '2026-12-01' }));
    await create(d, 'transactions', rows.transaction(u, a.id, { kind: 'transfer', to_wallet_id: b.id, amount_minor: 500, cost_minor: 15, occurred_on: '2026-12-02' }));
    const r = await d.get('/api/summary?from=2026-11-01&to=2026-12-31');
    expect(r.status).toBe(200);
    expect(r.body.rows).toEqual([
      { month: '2026-11', kind: 'cost', category_id: null, total_minor: 10, count: 1 },
      { month: '2026-11', kind: 'expense', category_id: null, total_minor: 1000, count: 1 },
      { month: '2026-12', kind: 'cost', category_id: null, total_minor: 55, count: 2 },
      { month: '2026-12', kind: 'income', category_id: null, total_minor: 4000, count: 1 },
    ]);
  });
});

describe('the transaction list: pages and the cost filter', () => {
  it('pages after a cursor walk every row once, newest first; has_cost=1 keeps only those with a cost', async () => {
    const { d, u } = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(u));
    const made: ServerRow[] = [];
    for (let i = 0; i < 7; i++) {
      // Two rows share each day, so the order needs created_at and id too.
      made.push(await create(d, 'transactions', rows.transaction(u, w.id, { occurred_on: `2026-12-${String(10 + Math.floor(i / 2)).padStart(2, '0')}`, cost_minor: i % 3 === 0 ? 25 : 0 })));
    }
    const all = (await d.get('/api/transactions?limit=1000')).body.transactions as ServerRow[];
    expect(all).toHaveLength(7);
    const seen: string[] = [];
    let after = '';
    for (let page = 0; page < 10; page++) {
      const r = await d.get(`/api/transactions?limit=3${after ? `&after=${encodeURIComponent(after)}` : ''}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const list = r.body.transactions as ServerRow[];
      seen.push(...list.map((t) => t.id));
      if (list.length < 3) break;
      const last = list.at(-1)!;
      after = `${last.occurred_on}|${last.created_at}|${last.id}`;
    }
    expect(seen).toEqual(all.map((t) => t.id));
    expect(new Set(seen).size).toBe(7);
    const withCost = (await d.get('/api/transactions?has_cost=1')).body.transactions as ServerRow[];
    expect(withCost.map((t) => t.id).sort()).toEqual(made.filter((t) => (t.cost_minor as number) > 0).map((t) => t.id).sort());
  });

  it('a broken cursor or has_cost value is a clear 400', async () => {
    const { d } = await newDevice();
    expect((await d.get('/api/transactions?after=yesterday')).status).toBe(400);
    expect((await d.get('/api/transactions?has_cost=yes')).status).toBe(400);
  });
});

describe('spending limits', () => {
  it('count expense amounts plus every cost in the window, by category when set; the same numbers as the shared rules', async () => {
    const { d, u } = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(u));
    const w2 = await create(d, 'wallets', rows.wallet(u, { name: 'W2' }));
    const food = await create(d, 'categories', rows.category(u, { name: 'Food' }));
    const txs = [
      // Wednesday 2026-12-23 is "today"; its week runs Monday 21 to Sunday 27.
      await create(d, 'transactions', rows.transaction(u, w.id, { category_id: food.id, amount_minor: 1000, cost_minor: 10, occurred_on: '2026-12-21' })),
      await create(d, 'transactions', rows.transaction(u, w.id, { amount_minor: 500, occurred_on: '2026-12-27' })),
      await create(d, 'transactions', rows.transaction(u, w.id, { amount_minor: 700, occurred_on: '2026-12-20' })), // the Sunday before
      await create(d, 'transactions', rows.transaction(u, w.id, { kind: 'income', amount_minor: 9000, cost_minor: 30, occurred_on: '2026-12-22' })),
      await create(d, 'transactions', rows.transaction(u, w.id, { kind: 'transfer', to_wallet_id: w2.id, amount_minor: 100, cost_minor: 5, occurred_on: '2026-12-23' })),
    ];
    const limits = [
      await create(d, 'spending_limits', limitRow(u, { period: 'week', amount_minor: 1500 })),
      await create(d, 'spending_limits', limitRow(u, { period: 'week', amount_minor: 2000, category_id: food.id, name: 'Food week' })),
      await create(d, 'spending_limits', limitRow(u, { period: 'month', amount_minor: 3000 })),
      await create(d, 'spending_limits', limitRow(u, { period: 'range', amount_minor: 800, starts_on: '2026-12-20', ends_on: '2026-12-20' })),
      await create(d, 'spending_limits', limitRow(u, { period: 'day', amount_minor: 100 })),
    ];
    const r = await d.get('/api/spending-limits?today=2026-12-23');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const got = new Map((r.body.limits as Array<{ id: string; from: string; to: string; spent_minor: number }>).map((l) => [l.id, l]));
    // week, all: 1010 + 500 + 30 + 5; week, food: 1010; month: + 700; the 20th: 700; today: the transfer's cost.
    expect(limits.map((l) => got.get(l.id)!.spent_minor)).toEqual([1545, 1010, 2245, 700, 5]);
    expect([got.get(limits[0]!.id)!.from, got.get(limits[0]!.id)!.to]).toEqual(['2026-12-21', '2026-12-27']);
    const shared = limitsProgress(limits as never, txs as never, '2026-12-23');
    expect(shared.map((p) => p.spent_minor)).toEqual([1545, 1010, 2245, 700, 5]);
    expect(shared.map((p) => p.level)).toEqual(['over', 'ok', 'ok', 'near', 'ok']);
  });

  it('a limit on an income category, a range without dates or a limit of 0 is refused; today is required', async () => {
    const { d, u } = await newDevice();
    const pay = await create(d, 'categories', rows.category(u, { name: 'Pay', kind: 'income' }));
    for (const bad of [
      limitRow(u, { category_id: pay.id }),
      limitRow(u, { period: 'range' }),
      limitRow(u, { period: 'range', starts_on: '2026-12-31', ends_on: '2026-12-01' }),
      limitRow(u, { period: 'month', starts_on: '2026-12-01', ends_on: '2026-12-31' }),
      limitRow(u, { amount_minor: 0 }),
    ]) {
      const r = await d.pushOne(buildCreate('spending_limits', bad));
      expect(r.status, JSON.stringify(bad)).toBe('rejected');
    }
    expect((await d.get('/api/spending-limits')).status).toBe(400);
  });

  it('a category a live limit points at cannot be deleted (has_children); with the limit deleted first it can', async () => {
    const { d, u } = await newDevice();
    const food = await create(d, 'categories', rows.category(u, { name: 'Food' }));
    const limit = await create(d, 'spending_limits', limitRow(u, { category_id: food.id }));
    const blocked = await d.pushOne(buildDelete('categories', food, new Date().toISOString()));
    expect([blocked.status, blocked.reason]).toEqual(['conflict', 'has_children']);
    expect((await d.pushOne(buildDelete('spending_limits', limit, new Date().toISOString()))).status).toBe('applied');
    expect((await d.pushOne(buildDelete('categories', food, new Date().toISOString()))).status).toBe('applied');
  });

  it('another user never sees or counts your limits', async () => {
    const one = await newDevice();
    const two = await newDevice();
    await create(one.d, 'spending_limits', limitRow(one.u, {}));
    expect((await two.d.get('/api/spending-limits?today=2026-12-23')).body.limits).toEqual([]);
  });

  it('a week at the ends of the calendar answers with dates the database takes, not a 500', async () => {
    const { d, u } = await newDevice();
    await create(d, 'spending_limits', limitRow(u, { period: 'week' }));
    const end = await d.get('/api/spending-limits?today=9999-12-31');
    expect(end.status).toBe(200);
    expect(end.body.limits[0]).toMatchObject({ from: '9999-12-27', to: '9999-12-31', spent_minor: 0 });
    const start = await d.get('/api/spending-limits?today=0100-01-01');
    expect(start.status).toBe(200);
    expect(start.body.limits[0]).toMatchObject({ from: '0099-12-28', to: '0100-01-03' });
  });
});

function limitRow(userId: string, o: Record<string, unknown>) {
  const at = new Date().toISOString();
  return {
    id: newId(),
    user_id: userId,
    created_at: at,
    updated_at: at,
    deleted_at: null,
    name: null,
    period: 'month',
    amount_minor: 10000,
    currency_code: 'PHP',
    category_id: null,
    starts_on: null,
    ends_on: null,
    ...o,
  };
}

describe('deleting a stash with its movements', () => {
  it('movements first, then the stash; the money is free again in the wallet; the stash alone is refused while movements live', async () => {
    const { d, u } = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(u, { opening_balance_minor: 10000 }));
    const stash = await create(d, 'stashes', rows.stash(u));
    const moves = [
      await create(d, 'stash_movements', rows.stashMovement(u, stash.id, w.id, { amount_minor: 3000 })),
      await create(d, 'stash_movements', rows.stashMovement(u, stash.id, w.id, { kind: 'withdraw', amount_minor: 1000 })),
    ];
    const wallet = async () => (await d.get('/api/wallets')).body.wallets[0] as { balance_minor: number; available_minor: number };
    expect(await wallet()).toMatchObject({ balance_minor: 10000, available_minor: 8000 });
    const now = () => new Date().toISOString();
    const early = await d.pushOne(buildDelete('stashes', stash, now()));
    expect([early.status, early.reason]).toEqual(['conflict', 'has_children']);
    const results = await d.pushOk(...moves.map((m) => buildDelete('stash_movements', m, now())), buildDelete('stashes', stash, now()));
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied', 'applied']);
    expect(await wallet()).toMatchObject({ balance_minor: 10000, available_minor: 10000 });
    expect((await d.get('/api/stashes')).body.stashes).toEqual([]);
  });
});

describe('changes queued on a stage 4 phone, sent after the update (garp-stage5 S2)', () => {
  /** A delete as a stage 4 phone queued it: every meaning field it knew, so no cost_minor. */
  const stage4Delete = (row: ServerRow) => {
    const m = buildDelete('transactions', row, new Date().toISOString());
    const { cost_minor: _cost, ...expect } = m.expect!;
    return { ...m, expect };
  };

  it('a transaction delete without cost_minor in its expect is applied while the cost is still 0', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u, { opening_balance_minor: 10000 }));
    const tx = await create(d, 'transactions', rows.transaction(u, cash.id, { amount_minor: 1000 }));
    const r = await d.pushOne(stage4Delete(tx));
    expect(r.status, JSON.stringify(r)).toBe('applied');
    expect((await d.get('/api/transactions')).body.transactions).toEqual([]);
    expect(((await d.get('/api/wallets')).body.wallets[0] as { balance_minor: number }).balance_minor).toBe(10000);
  });

  it('with a cost set meanwhile on another device it is a delete_edited conflict, and nothing is deleted', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u));
    const tx = await create(d, 'transactions', rows.transaction(u, cash.id, { amount_minor: 1000 }));
    expect((await d.pushOne(buildUpdate('transactions', tx, { cost_minor: 250 }, new Date().toISOString())!)).status).toBe('applied');
    const r = await d.pushOne(stage4Delete(tx));
    expect(r).toMatchObject({ status: 'conflict', reason: 'delete_edited' });
    expect(r.fields).toContain('cost_minor');
    expect((await d.get('/api/transactions')).body.transactions).toHaveLength(1);
  });

  it('a stage 5 delete is checked as before: the cost it expects must be the stored one', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u));
    const tx = await create(d, 'transactions', rows.transaction(u, cash.id, { amount_minor: 1000, cost_minor: 40 }));
    const wrong = buildDelete('transactions', { ...tx, cost_minor: 0 }, new Date().toISOString());
    expect(await d.pushOne(wrong)).toMatchObject({ status: 'conflict', reason: 'delete_edited' });
    expect((await d.pushOne(buildDelete('transactions', tx, new Date().toISOString()))).status).toBe('applied');
  });

  it('updates queued on a stage 4 phone need no help: they expect only the fields they change', async () => {
    const { d, u } = await newDevice();
    const cash = await create(d, 'wallets', rows.wallet(u));
    const tx = await create(d, 'transactions', rows.transaction(u, cash.id, { amount_minor: 1000 }));
    expect((await d.pushOne(buildUpdate('transactions', tx, { cost_minor: 75 }, new Date().toISOString())!)).status).toBe('applied');
    // The stage 4 phone changes the amount and the note; it never sends or expects a cost.
    // (2026-12-28: today's buildUpdate also sends and expects the amount's items, which a
    // stage 4 phone never knew, so its queued update is the same without them.)
    const built = buildUpdate('transactions', tx, { amount_minor: 1200, note: 'Lunch' }, new Date().toISOString())!;
    const { items: _items, ...queued } = built.expect!;
    const { items: _sent, ...set } = built.set;
    const up = { ...built, set, expect: queued };
    expect(Object.keys(up.expect).sort()).toEqual(['amount_minor', 'note']);
    expect(Object.keys(up.set).sort()).toEqual(['amount_minor', 'note', 'updated_at']);
    const r = await d.pushOne(up);
    expect(r.status).toBe('applied');
    expect(r.row).toMatchObject({ amount_minor: 1200, note: 'Lunch', cost_minor: 75 });
  });

  // 2026-12-28 (SCHEMA_VERSION 4): title and items are added fields too, and an
  // update that lacks them gets them now (an amount change must expect the items).
  it('only a delete or update that lacks an added field gets its old value; nothing else changes', () => {
    const id = newId();
    const del = { mutation_id: newId(), entity: 'transactions' as const, op: 'delete' as const, id, set: { deleted_at: 'x' }, expect: { amount_minor: 5 } };
    expect(withAddedFieldDefaults(del).expect).toEqual({ amount_minor: 5, cost_minor: 0, title: null, items: null });
    expect(del.expect).toEqual({ amount_minor: 5 });
    const sent = { ...del, expect: { amount_minor: 5, cost_minor: 40, title: 'Trip', items: null } };
    expect(withAddedFieldDefaults(sent)).toBe(sent);
    const update = { ...del, op: 'update' as const, set: { amount_minor: 6 } };
    expect(withAddedFieldDefaults(update).expect).toEqual({ amount_minor: 5, cost_minor: 0, title: null, items: null });
    const create = { ...del, op: 'create' as const, expect: null };
    expect(withAddedFieldDefaults(create)).toBe(create);
    const wallet = { ...del, entity: 'wallets' as const };
    expect(withAddedFieldDefaults(wallet)).toBe(wallet);
    const broken = { ...del, expect: null };
    expect(withAddedFieldDefaults(broken)).toBe(broken);
  });
});

describe('the oldest app version still served', () => {
  // 2026-12-28: the floor is 4 now (title and items); test/title-items.test.ts checks an app at 3.
  it('is 4 whatever MIN_SCHEMA_VERSION says: older apps would drop the cost (below 3) or the title and items (below 4)', () => {
    expect(SCHEMA_VERSION).toBe(4);
    expect(OLDEST_SAFE_SCHEMA_VERSION).toBe(4);
    expect(loadConfig({ MIN_SCHEMA_VERSION: '1' }).minSchemaVersion).toBe(4);
    expect(loadConfig({ MIN_SCHEMA_VERSION: '3' }).minSchemaVersion).toBe(4);
    expect(loadConfig({ MIN_SCHEMA_VERSION: '4' }).minSchemaVersion).toBe(4);
    expect(loadConfig({ MIN_SCHEMA_VERSION: '5' }).minSchemaVersion).toBe(5);
  });

  it('a push or pull at version 2 gets 426 "update the app", even on a server set to 1; /health says 4', async () => {
    const { d, u } = await newDevice();
    const push = await d.push([buildCreate('wallets', rows.wallet(u))], { schema_version: 2 });
    expect([push.status, push.body.error]).toEqual([426, 'upgrade_required']);
    const pull = await d.pull(0, undefined, { schema_version: '2' });
    expect(pull.status).toBe(426);
    expect((await call(server, 'GET', '/health')).body.min_schema_version).toBe(4);
  });
});

describe('signing up again while the code still works (option A)', () => {
  const PC = { 'x-test-from': 'pc' };
  const details = (email: string, password: string) => ({
    email,
    password,
    first_name: 'Ana',
    middle_name: null,
    last_name: 'Reyes',
    suffix: null,
    birth_date: '1995-03-02',
    mobile_number: '0917 123 4567',
    address: '1 Rizal St, Cebu',
  });

  it('only the PC that runs the API may replace it; other devices get signup_waiting with the minutes left; after it expires anyone may', async () => {
    const s = await startTestServer({ isThisPc: (c) => c.req.header('x-test-from') === 'pc' });
    try {
      const email = nextEmail('opta');
      expect((await call(s, 'POST', '/auth/register', { body: details(email, 'First1234') })).status).toBe(201);
      s.clock.advance(1.1);
      const other = await call(s, 'POST', '/auth/register', { body: details(email, 'Other1234') });
      expect([other.status, other.body.error]).toEqual([409, 'signup_waiting']);
      expect(other.body.message).toMatch(/works for 14 more minutes.*sign up again on the PC that runs NAMI\.$/);
      // The first sign-up still confirms with its code and password.
      const code = s.mail.codeFor(email);
      // The PC replaces it at once: the new details, a new code.
      expect((await call(s, 'POST', '/auth/register', { body: details(email, 'OnPc12345'), headers: PC })).status).toBe(201);
      expect(s.mail.codeFor(email)).not.toBe(code);
      const v = await call(s, 'POST', '/auth/verify', { body: { email, code: s.mail.codeFor(email), password: 'OnPc12345' } });
      expect(v.status, JSON.stringify(v.body)).toBe(200);

      const later = nextEmail('optb');
      expect((await call(s, 'POST', '/auth/register', { body: details(later, 'First1234') })).status).toBe(201);
      s.clock.advance(15.1);
      expect((await call(s, 'POST', '/auth/register', { body: details(later, 'Other1234') })).status).toBe(201);
    } finally {
      await s.close();
    }
  });

  it('with no PC rule (tests, or an API that cannot tell) nobody replaces it while the code works, and the answer names no PC', async () => {
    const email = nextEmail('optc');
    expect((await call(server, 'POST', '/auth/register', { body: details(email, 'First1234') })).status).toBe(201);
    const again = await call(server, 'POST', '/auth/register', { body: details(email, 'First1234') });
    expect([again.status, again.body.error]).toEqual([409, 'signup_waiting']);
    expect(again.body.message).not.toMatch(/PC/);
    // Resending the code is how the owner gets a new one meanwhile.
    server.clock.advance(1.1);
    expect((await call(server, 'POST', '/auth/resend', { body: { email } })).status).toBe(200);
  });
});

describe('migration 0006 on stage-4 data', () => {
  it('keeps every transaction (cost 0) and every balance, then counts costs', async () => {
    const client = new PGlite();
    await client.waitReady;
    await client.exec(`SET TIME ZONE 'UTC'`);
    const db = drizzle(client, { schema });
    const files = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
    expect(files.length).toBeGreaterThanOrEqual(7);
    const run = (list: typeof files) =>
      (db as unknown as { dialect: { migrate(m: unknown, s: unknown, c: unknown): Promise<void> } }).dialect.migrate(
        list,
        (db as unknown as { session: unknown }).session,
        { migrationsFolder: MIGRATIONS_DIR },
      );
    await run(files.slice(0, 6));
    const U = '0190a000-0000-7000-8000-000000000001';
    const W1 = '0190a000-0000-7000-8000-000000000002';
    const W2 = '0190a000-0000-7000-8000-000000000003';
    const at = '2026-12-20T00:00:00Z';
    await db.execute(sql`INSERT INTO app_users (id, email) VALUES (${U}, 'old@nami.local')`);
    await db.execute(sql`INSERT INTO user_sync_counters (user_id, last_seq) VALUES (${U}, 0)`);
    for (const [id, open] of [
      [W1, 100000],
      [W2, 50000],
    ] as const) {
      await db.execute(sql`INSERT INTO wallets (id, user_id, created_at, updated_at, name, kind, opening_balance_minor) VALUES (${id}, ${U}, ${at}, ${at}, 'W', 'cash', ${open})`);
    }
    const tx = (n: number, kind: string, amount: number, to: string | null = null) =>
      db.execute(
        sql`INSERT INTO transactions (id, user_id, created_at, updated_at, wallet_id, kind, amount_minor, occurred_on, to_wallet_id)
            VALUES (${`0190a000-0000-7000-8000-00000000010${n}`}, ${U}, ${at}, ${at}, ${W1}, ${kind}, ${amount}, '2026-12-20', ${to})`,
      );
    await tx(1, 'expense', 1000);
    await tx(2, 'income', 5000);
    await tx(3, 'transfer', 2000, W2);
    const balances = async () => (await db.execute(sql`SELECT wallet_id, balance_minor FROM wallet_balances ORDER BY wallet_id`)).rows.map((r) => Number((r as { balance_minor: unknown }).balance_minor));
    const rowsNow = async () => (await db.execute(sql`SELECT * FROM transactions ORDER BY id`)).rows as Array<Record<string, unknown>>;
    const before = await balances();
    const txBefore = await rowsNow();

    // Migration 0006 only (2026-12-28: 0007 adds title and items; test/title-items.test.ts covers it).
    await run(files.slice(0, 7));
    expect(await balances()).toEqual(before);
    expect((await rowsNow()).map(({ cost_minor, ...rest }) => [Number(cost_minor), rest])).toEqual(txBefore.map((r) => [0, r]));

    await db.execute(sql`UPDATE transactions SET cost_minor = 10 WHERE kind = 'expense'`);
    await db.execute(sql`UPDATE transactions SET cost_minor = 20 WHERE kind = 'income'`);
    await db.execute(sql`UPDATE transactions SET cost_minor = 5 WHERE kind = 'transfer'`);
    expect(await balances()).toEqual([100000 - 1010 + 4980 - 2005, 52000]);
    // The new table: stamped by the trigger, row-level security on.
    await db.execute(sql`INSERT INTO spending_limits (id, user_id, created_at, updated_at, period, amount_minor) VALUES ('0190a000-0000-7000-8000-000000000200', ${U}, ${at}, ${at}, 'week', 50000)`);
    const sl = (await db.execute(sql`SELECT server_seq FROM spending_limits`)).rows[0] as { server_seq: unknown };
    expect(Number(sl.server_seq)).toBeGreaterThan(0);
    const rls = (await db.execute(sql`SELECT relrowsecurity FROM pg_class WHERE relname = 'spending_limits'`)).rows[0] as { relrowsecurity: boolean };
    expect(rls.relrowsecurity).toBe(true);
    await client.close();
  });
});
