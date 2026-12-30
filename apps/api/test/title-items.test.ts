// A transaction's title and item rows on the API (2026-12-28, SCHEMA_VERSION
// 4, migration 0007): pushes that break the rules are refused, two devices
// never end up with one's items and the other's amount, older apps get 426,
// and migration 0007 adds the two columns without touching any row.
// In-memory PGlite only: no port, no email, no files.
import { PGlite } from '@electric-sql/pglite';
import { buildCreate, buildDelete, buildUpdate, newId, type MutationBody, type ServerRow } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR } from '../src/db/client';
import * as schema from '../src/db/schema';
import { Device, call, create, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

const TRIP = [
  { name: 'fare', amount_minor: 2500 },
  { name: 'food', amount_minor: 15000 },
  { name: 'entrance fee', amount_minor: 20000 },
  { name: 'tools', amount_minor: 15000 },
  { name: 'going home', amount_minor: 2500 },
];
const now = () => new Date().toISOString();

async function newDevice() {
  const user = await signIn(server);
  const d = new Device(server, user);
  const cash = await create(d, 'wallets', rows.wallet(user.userId, { opening_balance_minor: 100000 }));
  const bank = await create(d, 'wallets', rows.wallet(user.userId, { name: 'Bank', kind: 'bank' }));
  return { d, u: user.userId, user, cash: cash.id, bank: bank.id };
}

const trip = (u: string, wallet: string, o: Record<string, unknown> = {}) =>
  rows.transaction(u, wallet, { amount_minor: 55000, title: 'My December adventure', items: TRIP, ...o });

describe('pushes', () => {
  it('a trip with a title and items is stored, read back and pulled as sent', async () => {
    const { d, u, cash } = await newDevice();
    const tx = await create(d, 'transactions', trip(u, cash));
    expect(tx).toMatchObject({ title: 'My December adventure', items: TRIP, amount_minor: 55000 });
    expect((await d.get('/api/transactions')).body.transactions[0]).toMatchObject({ title: 'My December adventure', items: TRIP });
    const pulled = (await d.pullAll()).changes.find((c) => c.entity === 'transactions');
    expect(pulled?.row).toMatchObject({ items: TRIP });
    // Charts and balances still use the amount: 1,000.00 - 550.00.
    const cashNow = (await d.get('/api/wallets')).body.wallets.find((w: { id: string }) => w.id === cash);
    expect(cashNow.balance_minor).toBe(45000);
  });

  it('names with quotes and other characters are stored as typed (bound as JSON, never as SQL)', async () => {
    const { d, u, cash } = await newDevice();
    const items = [
      { name: `O'Brien's "tip"`, amount_minor: 100 },
      { name: "'); DROP TABLE transactions; --", amount_minor: 200 },
    ];
    const tx = await create(d, 'transactions', rows.transaction(u, cash, { amount_minor: 300, items }));
    expect(tx.items).toEqual(items);
  });

  it('refuses items that do not add up to the amount, on a create and on an update', async () => {
    const { d, u, cash } = await newDevice();
    const bad = await d.pushOne(buildCreate('transactions', trip(u, cash, { amount_minor: 55001 })));
    expect(bad).toMatchObject({ status: 'rejected', reason: 'validation' });
    expect(bad.message).toContain('the item amounts must add up to the amount');
    const tx = await create(d, 'transactions', trip(u, cash));
    // The amount alone, as if typed while the items stay: refused, the row stays as it was.
    const amountOnly = await d.pushOne(buildUpdate('transactions', tx, { amount_minor: 60000 }, now())!);
    expect(amountOnly).toMatchObject({ status: 'rejected', reason: 'validation' });
    const itemsOnly = await d.pushOne(buildUpdate('transactions', tx, { items: TRIP.slice(1) }, now())!);
    expect(itemsOnly).toMatchObject({ status: 'rejected', reason: 'validation' });
    expect((await d.get('/api/transactions')).body.transactions.find((t: ServerRow) => t.id === tx.id)).toMatchObject({ amount_minor: 55000, items: TRIP });
    // Both together: applied.
    const both = await d.pushOne(buildUpdate('transactions', tx, { amount_minor: 52500, items: TRIP.slice(1) }, now())!);
    expect(both).toMatchObject({ status: 'applied', row: { amount_minor: 52500, items: TRIP.slice(1) } });
  });

  it('refuses a title or items on a transfer, on a create and on an update', async () => {
    const { d, u, cash, bank } = await newDevice();
    const transfer = rows.transaction(u, cash, { kind: 'transfer', to_wallet_id: bank, amount_minor: 1000 });
    for (const extra of [{ title: 'Savings' }, { items: [{ name: 'part', amount_minor: 1000 }] }]) {
      const r = await d.pushOne(buildCreate('transactions', { ...transfer, id: newId(), ...extra }));
      expect(r, JSON.stringify(extra)).toMatchObject({ status: 'rejected', reason: 'validation' });
      expect(r.message).toContain('a transfer has no title and no items');
    }
    const tx = await create(d, 'transactions', transfer);
    expect(await d.pushOne(buildUpdate('transactions', tx, { title: 'Savings' }, now())!)).toMatchObject({ status: 'rejected', reason: 'validation' });
    // An expense with a title cannot become a transfer and keep it.
    const exp = await create(d, 'transactions', rows.transaction(u, cash, { title: 'Lunch out' }));
    expect(await d.pushOne(buildUpdate('transactions', exp, { kind: 'transfer', to_wallet_id: bank }, now())!)).toMatchObject({ status: 'rejected' });
    expect(await d.pushOne(buildUpdate('transactions', exp, { kind: 'transfer', to_wallet_id: bank, title: null }, now())!)).toMatchObject({ status: 'applied' });
  });

  it('an amount change is checked against the items it expects', async () => {
    const { d, u, cash } = await newDevice();
    const tx = await create(d, 'transactions', rows.transaction(u, cash, { amount_minor: 1000 }));
    const m: MutationBody = { mutation_id: newId(), entity: 'transactions', op: 'update', id: tx.id, set: { amount_minor: 2000, updated_at: now() }, expect: { amount_minor: 1000, items: 'x' } };
    expect(await d.pushOne(m)).toMatchObject({ status: 'conflict' }); // a wrong expectation never matches
    const good = buildUpdate('transactions', tx, { amount_minor: 2000 }, now())!;
    expect(good.expect).toEqual({ amount_minor: 1000, items: null });
    expect(await d.pushOne(good)).toMatchObject({ status: 'applied' });
  });
});

describe('two devices', () => {
  async function pair() {
    const a = await newDevice();
    const b = new Device(server, a.user);
    const tx = await create(a.d, 'transactions', trip(a.u, a.cash));
    return { ...a, b, tx };
  }

  it('both change the items of the same trip: the second gets edit_edit and the server keeps the first, whole', async () => {
    const { d, b, tx } = await pair();
    const fromA = buildUpdate('transactions', tx, { amount_minor: 40000, items: TRIP.filter((i) => i.name !== 'tools') }, now())!;
    expect(await d.pushOne(fromA)).toMatchObject({ status: 'applied' });
    const fromB = buildUpdate('transactions', tx, { amount_minor: 60000, items: [...TRIP, { name: 'snack', amount_minor: 5000 }] }, now())!;
    const r = await b.pushOne(fromB);
    expect(r).toMatchObject({ status: 'conflict', reason: 'edit_edit' });
    expect([...r.fields!].sort()).toEqual(['amount_minor', 'items']);
    expect(r.row).toMatchObject({ amount_minor: 40000, items: TRIP.filter((i) => i.name !== 'tools') });
  });

  it('one renames an item, the other changes an amount: edit_edit, never one\'s items with the other\'s amount', async () => {
    const { d, b, tx } = await pair();
    const renamed = TRIP.map((i) => (i.name === 'fare' ? { ...i, name: 'jeep fare' } : i));
    expect(await d.pushOne(buildUpdate('transactions', tx, { items: renamed }, now())!)).toMatchObject({ status: 'applied' });
    const more = TRIP.map((i) => (i.name === 'food' ? { ...i, amount_minor: 16000 } : i));
    const r = await b.pushOne(buildUpdate('transactions', tx, { amount_minor: 56000, items: more }, now())!);
    expect(r).toMatchObject({ status: 'conflict', reason: 'edit_edit', fields: ['items'] });
    expect(r.row).toMatchObject({ amount_minor: 55000, items: renamed });
  });

  it('an amount change queued by an app from before items, sent after its update, while items were added elsewhere: edit_edit', async () => {
    const { d, b, u, cash } = await newDevice().then(async (a) => ({ ...a, b: new Device(server, a.user) }));
    const tx = await create(d, 'transactions', rows.transaction(u, cash, { amount_minor: 10000 }));
    // The other device splits the typed 100.00 into two items of the same total.
    expect(await d.pushOne(buildUpdate('transactions', tx, { items: [{ name: 'a', amount_minor: 6000 }, { name: 'b', amount_minor: 4000 }] }, now())!)).toMatchObject({ status: 'applied' });
    // Queued before the update: it expects the amount only (the server fills in items: null).
    const queued: MutationBody = { mutation_id: newId(), entity: 'transactions', op: 'update', id: tx.id, set: { amount_minor: 12000, updated_at: now() }, expect: { amount_minor: 10000 } };
    const r = await b.pushOne(queued);
    expect(r).toMatchObject({ status: 'conflict', reason: 'edit_edit', fields: ['items'] });
    expect(r.row).toMatchObject({ amount_minor: 10000 });
    // The same queued change on a row nobody gave items is applied as before.
    const plain = await create(d, 'transactions', rows.transaction(u, cash, { amount_minor: 10000 }));
    expect(await b.pushOne({ ...queued, mutation_id: newId(), id: plain.id })).toMatchObject({ status: 'applied', row: { amount_minor: 12000, items: null } });
  });

  it('a title edit on one device and a note edit on the other both apply', async () => {
    const { d, b, tx } = await pair();
    expect(await d.pushOne(buildUpdate('transactions', tx, { title: 'Trip' }, now())!)).toMatchObject({ status: 'applied' });
    expect(await b.pushOne(buildUpdate('transactions', tx, { note: 'with friends' }, now())!)).toMatchObject({ status: 'applied', row: { title: 'Trip', note: 'with friends', items: TRIP } });
  });

  it('a delete from a device that did not see the items yet: delete_edited', async () => {
    const { d, b, u, cash } = await newDevice().then(async (a) => ({ ...a, b: new Device(server, a.user) }));
    const tx = await create(d, 'transactions', rows.transaction(u, cash, { amount_minor: 10000 }));
    expect(await d.pushOne(buildUpdate('transactions', tx, { items: [{ name: 'a', amount_minor: 10000 }] }, now())!)).toMatchObject({ status: 'applied' });
    const r = await b.pushOne(buildDelete('transactions', tx, now()));
    expect(r).toMatchObject({ status: 'conflict', reason: 'delete_edited', fields: ['items'] });
  });
});

describe('the oldest app version still served is 4', () => {
  it('a push or pull at version 3 gets 426 "update the app"; 4 works; /health says 4', async () => {
    const { d, u } = await newDevice();
    const push = await d.push([buildCreate('wallets', rows.wallet(u))], { schema_version: 3 });
    expect([push.status, push.body.error]).toEqual([426, 'upgrade_required']);
    const pull = await d.pull(0, undefined, { schema_version: '3' });
    expect([pull.status, pull.body.error]).toEqual([426, 'upgrade_required']);
    expect((await d.push([buildCreate('wallets', rows.wallet(u))], { schema_version: 4 })).status).toBe(200);
    expect((await d.pull(0, undefined, { schema_version: '4' })).status).toBe(200);
    expect((await call(server, 'GET', '/health')).body.min_schema_version).toBe(4);
  });
});

describe('migration 0007 on stage-5 data', () => {
  it('adds title and items as empty columns: every row and balance stays as it was; the CHECKs hold', async () => {
    const client = new PGlite();
    await client.waitReady;
    await client.exec(`SET TIME ZONE 'UTC'`);
    const db = drizzle(client, { schema });
    const files = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
    expect(files.length).toBeGreaterThanOrEqual(8);
    const run = (list: typeof files) =>
      (db as unknown as { dialect: { migrate(m: unknown, s: unknown, c: unknown): Promise<void> } }).dialect.migrate(
        list,
        (db as unknown as { session: unknown }).session,
        { migrationsFolder: MIGRATIONS_DIR },
      );
    await run(files.slice(0, 7)); // up to 0006 (stage 5)
    const U = '0190a000-0000-7000-8000-000000000001';
    const W1 = '0190a000-0000-7000-8000-000000000002';
    const W2 = '0190a000-0000-7000-8000-000000000003';
    const at = '2026-12-27T00:00:00Z';
    await db.execute(sql`INSERT INTO app_users (id, email) VALUES (${U}, 'stage5@nami.local')`);
    await db.execute(sql`INSERT INTO user_sync_counters (user_id, last_seq) VALUES (${U}, 0)`);
    for (const id of [W1, W2]) {
      await db.execute(sql`INSERT INTO wallets (id, user_id, created_at, updated_at, name, kind, opening_balance_minor) VALUES (${id}, ${U}, ${at}, ${at}, 'W', 'cash', 100000)`);
    }
    const tx = (n: number, kind: string, amount: number, cost: number, note: string | null, to: string | null = null) =>
      db.execute(
        sql`INSERT INTO transactions (id, user_id, created_at, updated_at, wallet_id, kind, amount_minor, cost_minor, occurred_on, note, to_wallet_id)
            VALUES (${`0190a000-0000-7000-8000-00000000010${n}`}, ${U}, ${at}, ${at}, ${W1}, ${kind}, ${amount}, ${cost}, '2026-12-27', ${note}, ${to})`,
      );
    await tx(1, 'expense', 55000, 0, '-25 fare, -150 food, -200 entrance fee, -150 tools, -25 going home');
    await tx(2, 'income', 5000, 100, null);
    await tx(3, 'transfer', 2000, 50, 'to savings', W2);
    const balances = async () => (await db.execute(sql`SELECT wallet_id, balance_minor FROM wallet_balances ORDER BY wallet_id`)).rows.map((r) => Number((r as { balance_minor: unknown }).balance_minor));
    const rowsNow = async () => (await db.execute(sql`SELECT * FROM transactions ORDER BY id`)).rows as Array<Record<string, unknown>>;
    const before = await balances();
    const txBefore = await rowsNow();
    expect(txBefore[0]).not.toHaveProperty('title');

    await migrate(db, { migrationsFolder: MIGRATIONS_DIR }); // 0007 (and anything after)
    expect(await balances()).toEqual(before);
    // Same rows, same values (the note stays the note: nothing moves into the title), plus two empty columns.
    expect((await rowsNow()).map(({ title, items, ...rest }) => [title, items, rest])).toEqual(txBefore.map((r) => [null, null, r]));

    const tryWrite = (q: ReturnType<typeof sql>) =>
      db.execute(q).then(
        () => 'ok',
        (e: { cause?: { code?: string }; code?: string }) => e.cause?.code ?? e.code ?? 'error',
      );
    const T1 = '0190a000-0000-7000-8000-000000000101';
    const T3 = '0190a000-0000-7000-8000-000000000103';
    expect(await tryWrite(sql`UPDATE transactions SET title = 'Trip', items = ${JSON.stringify([{ name: 'fare', amount_minor: 55000 }])}::jsonb WHERE id = ${T1}`)).toBe('ok');
    expect(await tryWrite(sql`UPDATE transactions SET title = '' WHERE id = ${T1}`)).toBe('23514');
    expect(await tryWrite(sql`UPDATE transactions SET title = ${'x'.repeat(101)} WHERE id = ${T1}`)).toBe('23514');
    expect(await tryWrite(sql`UPDATE transactions SET items = '[]'::jsonb WHERE id = ${T1}`)).toBe('23514');
    expect(await tryWrite(sql`UPDATE transactions SET items = '{"name":"fare"}'::jsonb WHERE id = ${T1}`)).toBe('23514');
    const many = JSON.stringify(Array.from({ length: 51 }, () => ({ name: 'a', amount_minor: 1 })));
    expect(await tryWrite(sql`UPDATE transactions SET items = ${many}::jsonb WHERE id = ${T1}`)).toBe('23514');
    expect(await tryWrite(sql`UPDATE transactions SET title = 'Savings' WHERE id = ${T3}`)).toBe('23514');
    expect(await tryWrite(sql`UPDATE transactions SET items = ${JSON.stringify([{ name: 'part', amount_minor: 2000 }])}::jsonb WHERE id = ${T3}`)).toBe('23514');
    expect(await tryWrite(sql`UPDATE transactions SET title = NULL, items = NULL WHERE id = ${T1}`)).toBe('ok');
    await client.close();
  });
});
