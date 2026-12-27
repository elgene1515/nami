// Stage 4 on the server: the new read numbers (income and expenses per month
// and category, each loan's charges and settled amounts) agree with the
// shared functions the phone uses, and migration 0003 keeps existing wallets.
// In-memory PGlite only, no port.
import { PGlite } from '@electric-sql/pglite';
import { flowRows, loanFigures, type FlowRow } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR } from '../src/db/client';
import * as schema from '../src/db/schema';
import { Device, create, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

const sorted = (list: FlowRow[]) =>
  [...list].sort((a, b) => `${a.month}|${a.kind}|${a.category_id ?? ''}`.localeCompare(`${b.month}|${b.kind}|${b.category_id ?? ''}`));

describe('GET /api/summary', () => {
  it('gives the same rows as flowRows() on the phone, with and without dates', async () => {
    const user = await signIn(server);
    const d = new Device(server, user);
    const w = await create(d, 'wallets', rows.wallet(user.userId, { opening_balance_minor: 100000 }));
    const w2 = await create(d, 'wallets', rows.wallet(user.userId, { name: 'Bank', kind: 'bank' }));
    const food = await create(d, 'categories', rows.category(user.userId, { name: 'Food', kind: 'expense' }));
    const pay = await create(d, 'categories', rows.category(user.userId, { name: 'Pay', kind: 'income' }));
    const made = [
      rows.transaction(user.userId, w.id, { amount_minor: 500, occurred_on: '2026-11-30', category_id: food.id }),
      rows.transaction(user.userId, w.id, { amount_minor: 700, occurred_on: '2026-12-01', category_id: food.id }),
      rows.transaction(user.userId, w.id, { amount_minor: 300, occurred_on: '2026-12-02', category_id: food.id }),
      rows.transaction(user.userId, w.id, { amount_minor: 50, occurred_on: '2026-12-03' }),
      rows.transaction(user.userId, w.id, { kind: 'income', amount_minor: 90000, occurred_on: '2026-12-15', category_id: pay.id }),
      rows.transaction(user.userId, w.id, { kind: 'transfer', to_wallet_id: w2.id, amount_minor: 1000, occurred_on: '2026-12-16' }),
    ];
    const saved = [];
    for (const t of made) saved.push(await create(d, 'transactions', t));
    // one deleted: left out on both sides
    saved.push({ ...(await create(d, 'transactions', rows.transaction(user.userId, w.id, { amount_minor: 9, occurred_on: '2026-12-04', deleted_at: new Date().toISOString() }))) });

    const all = await d.get('/api/summary');
    expect(all.status).toBe(200);
    expect(sorted(all.body.rows)).toEqual(sorted(flowRows(saved as never)));
    expect(all.body.rows).toHaveLength(4);

    const dec = await d.get('/api/summary?from=2026-12-01&to=2026-12-02');
    expect(dec.body.rows).toEqual([{ month: '2026-12', kind: 'expense', category_id: food.id, total_minor: 1000, count: 2 }]);
    expect(sorted(dec.body.rows)).toEqual(sorted(flowRows(saved as never, { from: '2026-12-01', to: '2026-12-02' })));

    expect((await d.get('/api/summary?from=2026-13-01')).status).toBe(400);
  });

  it('shows only the signed-in user\'s rows', async () => {
    const a = await signIn(server);
    const b = await signIn(server);
    const da = new Device(server, a);
    const w = await create(da, 'wallets', rows.wallet(a.userId));
    await create(da, 'transactions', rows.transaction(a.userId, w.id, { amount_minor: 100, occurred_on: '2026-12-01' }));
    const theirs = await new Device(server, b).get('/api/summary');
    expect(theirs.body.rows).toEqual([]);
  });
});

describe('GET /api/loans: charged and settled', () => {
  it('match loanFigures() on the phone; outstanding = principal + charged - settled', async () => {
    const user = await signIn(server);
    const d = new Device(server, user);
    const w = await create(d, 'wallets', rows.wallet(user.userId, { opening_balance_minor: 100000 }));
    const loan = await create(d, 'loans', rows.loan(user.userId, { principal_minor: 10000, wallet_id: w.id }));
    const entries = [
      await create(d, 'loan_entries', rows.loanEntry(user.userId, loan.id, { kind: 'charge', amount_minor: 500 })),
      await create(d, 'loan_entries', rows.loanEntry(user.userId, loan.id, { kind: 'payment', amount_minor: 3000, wallet_id: w.id })),
      await create(d, 'loan_entries', rows.loanEntry(user.userId, loan.id, { kind: 'writeoff', amount_minor: 1000 })),
      await create(d, 'loan_entries', rows.loanEntry(user.userId, loan.id, { kind: 'payment', amount_minor: 99, deleted_at: new Date().toISOString() })),
    ];
    const empty = await create(d, 'loans', rows.loan(user.userId, { principal_minor: 2000 }));
    const r = await d.get('/api/loans');
    expect(r.status).toBe(200);
    const got = r.body.loans.find((l: { id: string }) => l.id === loan.id);
    expect(got).toMatchObject({ charged_minor: 500, settled_minor: 4000, outstanding_minor: 6500 });
    expect(got.outstanding_minor).toBe(got.principal_minor + got.charged_minor - got.settled_minor);
    expect(r.body.loans.find((l: { id: string }) => l.id === empty.id)).toMatchObject({ charged_minor: 0, settled_minor: 0 });
    const phone = loanFigures({ wallets: [], transactions: [], stashes: [], stash_movements: [], loans: [loan, empty] as never, loan_entries: entries as never });
    expect(phone.get(loan.id)).toEqual({ charged_minor: 500, settled_minor: 4000 });
    expect(phone.get(empty.id)).toEqual({ charged_minor: 0, settled_minor: 0 });
  });
});

describe('migration 0003 (wallet number)', () => {
  it('keeps every wallet saved before it, with no number', async () => {
    const client = new PGlite();
    await client.waitReady;
    await client.exec(`SET TIME ZONE 'UTC'`);
    const db = drizzle(client, { schema });
    const files = readMigrationFiles({ migrationsFolder: MIGRATIONS_DIR });
    expect(files.length).toBeGreaterThanOrEqual(4);
    // Only the migrations of stage 3 first (the same call migrate() makes, with the first three).
    await (db as unknown as { dialect: { migrate(m: unknown, s: unknown, c: unknown): Promise<void> } }).dialect.migrate(
      files.slice(0, 3),
      (db as unknown as { session: unknown }).session,
      { migrationsFolder: MIGRATIONS_DIR },
    );
    const userId = '0190a000-0000-7000-8000-000000000001';
    const walletId = '0190a000-0000-7000-8000-000000000002';
    await db.execute(sql`INSERT INTO app_users (id, email) VALUES (${userId}, 'old@nami.local')`);
    await db.execute(sql`INSERT INTO user_sync_counters (user_id, last_seq) VALUES (${userId}, 0)`);
    await db.execute(
      sql`INSERT INTO wallets (id, user_id, created_at, updated_at, name, kind, opening_balance_minor)
          VALUES (${walletId}, ${userId}, '2026-12-20T00:00:00Z', '2026-12-20T00:00:00Z', 'Cash', 'cash', 4321)`,
    );
    const before = (await db.execute(sql`SELECT * FROM wallets WHERE id = ${walletId}`)).rows[0] as Record<string, unknown>;
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    const after = (await db.execute(sql`SELECT * FROM wallets WHERE id = ${walletId}`)).rows[0] as Record<string, unknown>;
    expect(after).toEqual({ ...before, account_number: null });
    await client.close();
  });
});
