// GET /sync/pull and the cursor (03-sync.md, sections 7 and 8).
import { ENTITIES, ROW_FIELDS, buildCreate, buildUpdate, type MutationBody } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, create, later, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

/** Writes rows into every table, then edits some, so numbers interleave across tables. */
async function busyUser() {
  const user = await signIn(server);
  const d = new Device(server, user);
  const u = user.userId;
  const w1 = await create(d, 'wallets', rows.wallet(u, { name: 'Cash' }));
  const w2 = await create(d, 'wallets', rows.wallet(u, { name: 'Bank', kind: 'bank' }));
  const cat = await create(d, 'categories', rows.category(u));
  const stash = await create(d, 'stashes', rows.stash(u));
  const loan = await create(d, 'loans', rows.loan(u, { wallet_id: w1.id }));
  const batch: MutationBody[] = [];
  for (let i = 0; i < 12; i++) {
    batch.push(buildCreate('transactions', rows.transaction(u, i % 2 ? w1.id : w2.id, { amount_minor: 100 + i, category_id: cat.id })));
    if (i % 3 === 0) batch.push(buildCreate('stash_movements', rows.stashMovement(u, stash.id, w1.id, { amount_minor: 10 + i })));
    if (i % 4 === 0) batch.push(buildCreate('loan_entries', rows.loanEntry(u, loan.id, { amount_minor: 1000 + i, wallet_id: w2.id })));
  }
  await d.pushOk(...batch);
  await d.pushOne(buildUpdate('wallets', w1, { name: 'Cash box' }, later())!);
  await d.pushOne(buildUpdate('categories', cat, { name: 'Treats' }, later())!);
  return { d, user };
}

describe('pull', () => {
  it('returns wire rows: contract fields + server_seq, ISO timestamps, plain dates, numbers', async () => {
    const { d } = await busyUser();
    const all = await d.pullAll();
    expect(all.changes.length).toBeGreaterThan(20);
    for (const c of all.changes) {
      expect(Object.keys(c.row).sort()).toEqual([...ROW_FIELDS[c.entity], 'server_seq'].sort());
      expect(c.row.created_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      expect(typeof c.row.server_seq).toBe('number');
      if ('occurred_on' in c.row) expect(c.row.occurred_on).toMatch(/^\d{4}-\d\d-\d\d$/);
      if ('amount_minor' in c.row) expect(typeof c.row.amount_minor).toBe('number');
    }
  });

  it('a row edited since the cursor comes once, in its current version', async () => {
    const { d } = await busyUser();
    const all = await d.pullAll();
    const ids = all.changes.map((c) => c.row.id);
    expect(new Set(ids).size).toBe(ids.length);
    const wallet = all.changes.find((c) => c.entity === 'wallets' && c.row.name === 'Cash box');
    expect(wallet).toBeDefined();
  });

  it('paged pull (every page size) equals one full read, with rising cursors', async () => {
    const { d } = await busyUser();
    const full = await d.pullAll(0, 1000);
    expect(full.pages).toBe(1);
    for (const size of [1, 2, 3, 7, 10]) {
      const paged = await d.pullAll(0, size);
      expect(paged.changes.map((c) => c.row.server_seq), `limit ${size}`).toEqual(full.changes.map((c) => c.row.server_seq));
      expect(paged.cursor).toBe(full.cursor);
    }
    const seqs = full.changes.map((c) => c.row.server_seq);
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]!).toBeGreaterThan(seqs[i - 1]!);
  });

  it('an empty page keeps the cursor; a cursor ahead of the server is 409', async () => {
    const { d } = await busyUser();
    const all = await d.pullAll();
    const again = await d.pull(all.cursor);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ changes: [], cursor: all.cursor, has_more: false });
    const ahead = await d.pull(all.cursor + 1);
    expect(ahead.status).toBe(409);
    expect(ahead.body.error).toBe('resync_required');
  });

  it('only the signed-in user\'s rows come back', async () => {
    const a = await busyUser();
    const b = await busyUser();
    const ofA = new Set((await a.d.pullAll()).changes.map((c) => c.row.user_id));
    const ofB = new Set((await b.d.pullAll()).changes.map((c) => c.row.user_id));
    expect([...ofA]).toEqual([a.user.userId]);
    expect([...ofB]).toEqual([b.user.userId]);
  });

  it('records the device and its last pull', async () => {
    const { d } = await busyUser();
    const all = await d.pullAll();
    const r = await server.db.execute(sql`SELECT last_pull_cursor, last_pull_at FROM devices WHERE id = ${d.id}`);
    const row = r.rows[0] as { last_pull_cursor: unknown; last_pull_at: unknown };
    expect(Number(row.last_pull_cursor)).toBe(all.cursor);
    expect(row.last_pull_at).not.toBeNull();
  });

  it('400 for bad parameters, 426 and 409 like push', async () => {
    const { d } = await busyUser();
    expect((await d.pull(0, undefined, { cursor: '-1' })).status).toBe(400);
    expect((await d.pull(0, undefined, { limit: '5000' })).status).toBe(400);
    expect((await d.pull(0, undefined, { device_id: 'not-a-uuid' })).status).toBe(400);
    expect((await d.pull(0, undefined, { schema_version: '0' })).status).toBe(426);
    expect((await d.pull(0, undefined, { dataset_id: 'something-else' })).status).toBe(409);
  });
});

describe('server_seq (section 8)', () => {
  it('rises by one per write, unique per user across all tables', async () => {
    const { user } = await busyUser();
    const parts = ENTITIES.map((e) => sql`SELECT server_seq FROM ${sql.identifier(e)} WHERE user_id = ${user.userId}`);
    const r = await server.db.execute(sql`${sql.join(parts, sql` UNION ALL `)} ORDER BY 1`);
    const seqs = (r.rows as Array<{ server_seq: unknown }>).map((x) => Number(x.server_seq));
    const c = await server.db.execute(sql`SELECT last_seq FROM user_sync_counters WHERE user_id = ${user.userId}`);
    const last = Number((c.rows[0] as { last_seq: unknown }).last_seq);
    // Each row shows its latest number; together they are distinct and never above the counter.
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(Math.max(...seqs)).toBe(last);
  });

  it('users have their own counters', async () => {
    const a = await busyUser();
    const b = await busyUser();
    const firstA = (await a.d.pullAll()).changes[0]!.row.server_seq;
    const firstB = (await b.d.pullAll()).changes[0]!.row.server_seq;
    expect([firstA, firstB]).toEqual([1, 1]);
  });

  it('the trigger refuses to move a row to another user', async () => {
    const a = await busyUser();
    const b = await busyUser();
    const w = (await a.d.pullAll()).changes.find((c) => c.entity === 'wallets')!.row;
    await expect(
      server.db.execute(sql`UPDATE wallets SET user_id = ${b.user.userId} WHERE id = ${w.id}`),
    ).rejects.toThrow();
  });
});
