// Stage 5 on the phone: the cost of a transaction in the phone's balances
// (the same as the server's views), spending limits (the same sums as the
// API), deleting a stash with its movements and a category with its limits
// (queued children first, synced without an issue), and the phone migration
// 0002 on stage-4 data. Against the real API in-process (in-memory PGlite, no
// port) and the in-memory test SQLite.
import { ENTITIES, REFERENCES, newId } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call, startTestServer, type TestServer } from '../../api/test/helpers';
import bundle from '../src/db/migrations';
import { deleteCategoryWithMove, deleteStashWithMovements } from '../src/repo/actions';
import { limitsOnCategory, limitsView, walletsView } from '../src/repo/queries';
import { UPLOAD_ORDER, uploadEverything } from '../src/sync/reset';
import { Phone, now, wallet } from './phone';
import { openTestDb } from './sqlite-node';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
const email = () => `stage5-phone-${++n}@nami.local`;
const tx = (walletId: string, o: Record<string, unknown>) => ({
  kind: 'expense',
  wallet_id: walletId,
  to_wallet_id: null,
  category_id: null,
  amount_minor: 1000,
  occurred_on: '2026-12-23',
  note: null,
  ...o,
});

describe('the cost on the phone', () => {
  it('balances count it like the server: expense -(amount + cost), income +amount - cost, transfer -(amount + cost) / +amount', async () => {
    const p = await Phone.signIn(server, email());
    const cash = p.add('wallets', wallet('Cash', 100000));
    const bank = p.add('wallets', wallet('Bank', 50000));
    p.add('transactions', tx(cash, { amount_minor: 1000, cost_minor: 10 }));
    p.add('transactions', tx(cash, { kind: 'income', amount_minor: 5000, cost_minor: 20 }));
    p.add('transactions', tx(cash, { kind: 'transfer', to_wallet_id: bank, amount_minor: 2000, cost_minor: 5 }));
    p.add('transactions', tx(bank, { amount_minor: 300 })); // no cost given: 0
    const phone = new Map(walletsView(p.db).map((w) => [w.id, w.balance_minor]));
    expect(phone.get(cash)).toBe(100000 - 1010 + 4980 - 2005);
    expect(phone.get(bank)).toBe(52000 - 300);

    await p.sync();
    expect(p.outbox()).toHaveLength(0);
    expect(p.conflicts()).toHaveLength(0);
    const web = await call(server, 'GET', '/api/wallets', { token: p.token! });
    for (const w of web.body.wallets as Array<{ id: string; balance_minor: number }>) expect(w.balance_minor).toBe(phone.get(w.id));
  });

  it('a cost changed on one phone reaches the other phone and its balance', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 10000));
    const t = a.add('transactions', tx(w, { amount_minor: 1000 }));
    await a.sync();
    const b = await Phone.signIn(server, mail);
    await b.sync();
    a.edit('transactions', t, { cost_minor: 250 });
    await a.sync();
    await b.sync();
    expect(b.row('transactions', t)!.cost_minor).toBe(250);
    expect(walletsView(b.db).find((x) => x.id === w)!.balance_minor).toBe(10000 - 1250);
  });
});

describe('spending limits on the phone', () => {
  it('the phone counts the same spending as the API, and the limit syncs', async () => {
    const p = await Phone.signIn(server, email());
    const w = p.add('wallets', wallet('Cash', 100000));
    const w2 = p.add('wallets', wallet('Bank'));
    const food = p.add('categories', { name: 'Food', kind: 'expense', icon: null, color: null, sort_order: 0, archived_at: null });
    p.add('transactions', tx(w, { category_id: food, amount_minor: 1000, cost_minor: 10, occurred_on: '2026-12-21' }));
    p.add('transactions', tx(w, { amount_minor: 500, occurred_on: '2026-12-27' }));
    p.add('transactions', tx(w, { kind: 'transfer', to_wallet_id: w2, amount_minor: 100, cost_minor: 5, occurred_on: '2026-12-23' }));
    p.add('transactions', tx(w, { amount_minor: 700, occurred_on: '2026-12-20' }));
    const all = p.add('spending_limits', { period: 'week', amount_minor: 1500 });
    const onFood = p.add('spending_limits', { period: 'week', amount_minor: 2000, category_id: food, name: 'Food week' });
    const phone = limitsView(p.db, '2026-12-23');
    expect(phone.map((x) => [x.limit.id, x.spent_minor, x.level])).toEqual([
      [all, 1515, 'over'],
      [onFood, 1010, 'ok'],
    ]);
    await p.sync();
    expect(p.conflicts()).toHaveLength(0);
    const api = await call(server, 'GET', '/api/spending-limits?today=2026-12-23', { token: p.token! });
    expect((api.body.limits as Array<{ id: string; spent_minor: number }>).map((l) => [l.id, l.spent_minor])).toEqual([
      [all, 1515],
      [onFood, 1010],
    ]);
  });

  it('deleting a category: its limits move with the transactions, or are deleted with "No category"; both sync', async () => {
    const p = await Phone.signIn(server, email());
    const cat = (name: string) => p.add('categories', { name, kind: 'expense', icon: null, color: null, sort_order: 0, archived_at: null });
    const food = cat('Food');
    const meals = cat('Meals');
    const snacks = cat('Snacks');
    const onFood = p.add('spending_limits', { period: 'month', amount_minor: 5000, category_id: food });
    const onSnacks = p.add('spending_limits', { period: 'month', amount_minor: 5000, category_id: snacks });
    await p.sync();
    expect(limitsOnCategory(p.db, food)).toBe(1);
    expect(deleteCategoryWithMove(p.db, food, meals, now())).toEqual({ moved: 0, uncategorized: 0, limitsMoved: 1, limitsDeleted: 0 });
    expect(p.row('spending_limits', onFood)!.category_id).toBe(meals);
    expect(deleteCategoryWithMove(p.db, snacks, null, now())).toMatchObject({ limitsMoved: 0, limitsDeleted: 1 });
    expect(p.row('spending_limits', onSnacks)!.deleted_at).not.toBeNull();
    await p.sync();
    expect(p.outbox()).toHaveLength(0);
    expect(p.conflicts()).toHaveLength(0);
    const api = await call(server, 'GET', '/api/spending-limits?today=2026-12-23', { token: p.token! });
    expect((api.body.limits as Array<{ id: string; category_id: string }>).map((l) => [l.id, l.category_id])).toEqual([[onFood, meals]]);
  });
});

describe('deleting a stash on the phone', () => {
  it('the movements are queued before the stash; the server applies all; the other phone sees it gone and the money free', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 10000));
    const stash = a.add('stashes', { name: 'Trip', currency_code: 'PHP', target_minor: null, target_on: null, note: null, icon: null, color: null, sort_order: 0, archived_at: null });
    const move = (kind: string, amount: number) =>
      a.add('stash_movements', { stash_id: stash, wallet_id: w, kind, amount_minor: amount, occurred_on: '2026-12-23', note: null });
    move('allocate', 3000);
    move('withdraw', 1000);
    await a.sync();
    const b = await Phone.signIn(server, mail);
    await b.sync();
    expect(walletsView(b.db)[0]).toMatchObject({ balance_minor: 10000, available_minor: 8000 });

    expect(deleteStashWithMovements(a.db, stash, now())).toBe(2);
    const queued = a.outbox().map((o) => `${o.entity}:${o.op}`);
    expect(queued).toEqual(['stash_movements:delete', 'stash_movements:delete', 'stashes:delete']);
    await a.sync();
    expect(a.outbox()).toHaveLength(0);
    expect(a.conflicts()).toHaveLength(0);
    await b.sync();
    expect(b.rows('stashes')).toHaveLength(0);
    expect(b.rows('stash_movements')).toHaveLength(0);
    expect(walletsView(b.db)[0]).toMatchObject({ balance_minor: 10000, available_minor: 10000 });
  });

  it('a stash already deleted is refused with a clear message', async () => {
    const p = await Phone.signIn(server, email());
    const stash = p.add('stashes', { name: 'Gone', currency_code: 'PHP', target_minor: null, target_on: null, note: null, icon: null, color: null, sort_order: 0, archived_at: null });
    deleteStashWithMovements(p.db, stash, now());
    expect(() => deleteStashWithMovements(p.db, stash, now())).toThrow(/not on this phone/);
  });
});

describe('"Upload this phone\'s data" after a server reset (garp-stage5 S1)', () => {
  it('the upload order holds every entity once, each after the ones it points at', () => {
    expect([...UPLOAD_ORDER].sort()).toEqual([...ENTITIES].sort());
    expect(new Set(UPLOAD_ORDER).size).toBe(UPLOAD_ORDER.length);
    UPLOAD_ORDER.forEach((entity, i) => {
      for (const r of REFERENCES[entity]) expect(UPLOAD_ORDER.indexOf(r.entity), `${entity} -> ${r.entity}`).toBeLessThan(i);
    });
  });

  it('queues the spending limits too, after their category', async () => {
    const p = await Phone.signIn(server, email());
    const food = p.add('categories', { name: 'Food', kind: 'expense', icon: null, color: null, sort_order: 0, archived_at: null });
    const limit = p.add('spending_limits', { period: 'month', amount_minor: 5000, category_id: food });
    await p.sync();
    uploadEverything(p.db, now());
    const queued = p.outbox().map((o) => `${o.entity}:${o.op}:${o.row_id}`);
    expect(queued).toContain(`spending_limits:create:${limit}`);
    expect(queued.indexOf(`spending_limits:create:${limit}`)).toBeGreaterThan(queued.indexOf(`categories:create:${food}`));
    expect(p.row('spending_limits', limit)!.sync_status).toBe('pending');
  });
});

describe('a delete queued before the update (garp-stage5 S2)', () => {
  it('a transaction delete recorded without cost_minor still syncs: applied on the server, no sync issue', async () => {
    const mail = email();
    const p = await Phone.signIn(server, mail);
    const w = p.add('wallets', wallet('Cash', 10000));
    const t = p.add('transactions', tx(w, { amount_minor: 1000 }));
    await p.sync();
    p.remove('transactions', t);
    // What a stage 4 phone recorded: the expectation without the cost (the field did not exist yet).
    p.db.run(sql`UPDATE outbox SET expect = json_remove(expect, '$.cost_minor') WHERE entity = 'transactions' AND op = 'delete'`);
    expect(p.outbox()[0]!.expect).not.toHaveProperty('cost_minor');
    await p.sync();
    expect(p.outbox()).toHaveLength(0);
    expect(p.conflicts()).toHaveLength(0);
    const web = await Phone.signIn(server, mail);
    await web.sync();
    expect(web.rows('transactions')).toHaveLength(0);
    expect(walletsView(web.db)[0]!.balance_minor).toBe(10000);
  });
});

describe('the phone migration 0002 keeps stage-4 data', () => {
  it('every transaction keeps its values and gets cost 0; the limits table is there', async () => {
    const stage4 = {
      journal: { ...bundle.journal, entries: bundle.journal.entries.slice(0, 2) },
      migrations: { m0000: bundle.migrations.m0000!, m0001: bundle.migrations.m0001! },
    };
    expect(bundle.journal.entries.length).toBeGreaterThanOrEqual(3);
    const db = await openTestDb(stage4);
    const id = newId();
    db.run(
      sql`INSERT INTO transactions (id, user_id, created_at, updated_at, kind, wallet_id, amount_minor, occurred_on, note, sync_status, synced_seq)
          VALUES (${id}, ${newId()}, '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z', 'expense', ${newId()}, 4321, '2026-12-20', 'Lunch', 'synced', 9)`,
    );
    const before = db.all<Record<string, unknown>>(sql`SELECT * FROM transactions WHERE id = ${id}`)[0]!;
    // Migration 0002 only (2026-12-28: 0003 adds title and items; test/title-items-phone.test.ts covers it).
    const upTo0002 = {
      journal: { ...bundle.journal, entries: bundle.journal.entries.slice(0, 3) },
      migrations: { m0000: bundle.migrations.m0000!, m0001: bundle.migrations.m0001!, m0002: bundle.migrations.m0002! },
    };
    await migrate(db, upTo0002);
    const after = db.all<Record<string, unknown>>(sql`SELECT * FROM transactions WHERE id = ${id}`)[0]!;
    expect(after).toEqual({ ...before, cost_minor: 0 });
    expect(db.all(sql`SELECT * FROM spending_limits`)).toEqual([]);
  });
});
