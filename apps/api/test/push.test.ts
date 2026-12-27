// POST /sync/push against 03-sync.md sections 5, 6, 9, 10 and 11.
import {
  MAX_BATCH,
  buildCreate,
  buildDelete,
  buildRestore,
  buildUpdate,
  newId,
  type MutationBody,
} from '@nami/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, call, create, later, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

async function newDevice(platform: 'android' | 'web' = 'android') {
  return new Device(server, await signIn(server), platform);
}

async function counter(userId: string): Promise<number> {
  const r = await server.db.execute(sql`SELECT last_seq FROM user_sync_counters WHERE user_id = ${userId}`);
  return Number((r.rows[0] as { last_seq: unknown }).last_seq);
}

async function logCount(userId: string): Promise<number> {
  const r = await server.db.execute(sql`SELECT count(*)::int AS n FROM sync_mutations WHERE user_id = ${userId}`);
  return Number((r.rows[0] as { n: unknown }).n);
}

describe('create', () => {
  it('applies, returns the full row with a server_seq from the user counter', async () => {
    const d = await newDevice();
    const before = await counter(d.user.userId);
    const w = rows.wallet(d.user.userId, { name: '  GCash  ', kind: 'ewallet', opening_balance_minor: 100000 });
    const r = await d.pushOne(buildCreate('wallets', w));
    expect(r.status).toBe('applied');
    expect(r.row).toMatchObject({ id: w.id, name: 'GCash', opening_balance_minor: 100000, server_seq: before + 1 });
    expect(r.row).not.toHaveProperty('last_device_id');
    expect(r.row).not.toHaveProperty('server_updated_at');
    expect(await counter(d.user.userId)).toBe(before + 1);
  });

  it('a second create of the same row is unchanged (row UUID layer)', async () => {
    const d = await newDevice();
    const w = rows.wallet(d.user.userId);
    await create(d, 'wallets', w);
    const again = await d.pushOne(buildCreate('wallets', { ...w, name: 'Other name' }));
    expect(again.status).toBe('unchanged');
    expect(again.row!.name).toBe('Cash');
  });
});

describe('retries and idempotency (section 10)', () => {
  it('the same batch twice: second answer is replayed, nothing applied twice', async () => {
    const d = await newDevice();
    const w = rows.wallet(d.user.userId);
    const batch = [buildCreate('wallets', w), buildCreate('transactions', rows.transaction(d.user.userId, w.id))];
    const first = await d.pushOk(...batch);
    const seq = await counter(d.user.userId);
    const second = await d.pushOk(...batch);
    expect(second.map((r) => r.status)).toEqual(['applied', 'applied']);
    expect(second.every((r) => r.replayed === true)).toBe(true);
    expect(second.map((r) => r.row!.server_seq)).toEqual(first.map((r) => r.row!.server_seq));
    expect(await counter(d.user.userId)).toBe(seq);
  });

  it('a replay returns the stored conflict, with the current row', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId, { opening_balance_minor: 100 }));
    await d.pushOne(buildUpdate('wallets', w, { opening_balance_minor: 200 }, later())!);
    const stale = buildUpdate('wallets', w, { opening_balance_minor: 300 }, later())!;
    const a = await d.pushOne(stale);
    const b = await d.pushOne(stale);
    expect(a).toMatchObject({ status: 'conflict', reason: 'edit_edit', fields: ['opening_balance_minor'] });
    expect(b).toMatchObject({ status: 'conflict', reason: 'edit_edit', fields: ['opening_balance_minor'], replayed: true });
    expect(b.row!.opening_balance_minor).toBe(200);
  });

  it('after the log is cleaned up, an old retry is decided by values (E3 variant)', async () => {
    const d = await newDevice();
    const w = rows.wallet(d.user.userId);
    const m = buildCreate('wallets', w);
    await d.pushOne(m);
    // Simulates the 30-day clean-up (this is the test's own in-memory database).
    await server.db.execute(sql`DELETE FROM sync_mutations WHERE user_id = ${d.user.userId}`);
    const r = await d.pushOne(m);
    expect(r.status).toBe('unchanged');
    expect(r.replayed).toBeUndefined();
  });

  it('logs every outcome except deferred', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId)); // applied: 1
    await d.pushOne(buildCreate('wallets', w)); // unchanged: 2
    await d.pushOne(buildCreate('wallets', rows.wallet(d.user.userId, { name: '' }))); // rejected: 3
    const missing = rows.transaction(d.user.userId, newId());
    const deferred = await d.pushOne(buildCreate('transactions', missing)); // deferred: not logged
    expect(deferred).toMatchObject({ status: 'deferred', reason: 'parent_missing', parent: { entity: 'wallets' } });
    expect(await logCount(d.user.userId)).toBe(3);
  });
});

describe('validation (step 5.2) and ownership (step 5.3)', () => {
  it('rejects bad values but keeps going with the rest of the batch', async () => {
    const d = await newDevice();
    const w = rows.wallet(d.user.userId);
    const results = await d.pushOk(
      buildCreate('wallets', w),
      buildCreate('transactions', rows.transaction(d.user.userId, w.id, { amount_minor: 0 })),
      buildCreate('transactions', rows.transaction(d.user.userId, w.id, { amount_minor: 1.5 })),
      buildCreate('transactions', rows.transaction(d.user.userId, w.id, { occurred_on: '2026-02-30' })),
      buildCreate('transactions', rows.transaction(d.user.userId, w.id, { amount_minor: 2500 })),
    );
    expect(results.map((r) => r.status)).toEqual(['applied', 'rejected', 'rejected', 'rejected', 'applied']);
    expect(results[1]).toMatchObject({ reason: 'validation' });
    expect(results[1]!.message).toContain('amount_minor');
  });

  it('a create must belong to the signed-in user', async () => {
    const d = await newDevice();
    const other = await signIn(server);
    const r = await d.pushOne(buildCreate('wallets', rows.wallet(other.userId)));
    expect(r).toMatchObject({ status: 'rejected', reason: 'validation' });
    expect(r.message).toContain('user_id');
  });

  it('refuses server-owned and unknown fields, user_id changes, and missing expect', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const bad: MutationBody[] = [
      { mutation_id: newId(), entity: 'wallets', op: 'update', id: w.id, set: { server_seq: 999 }, expect: {} },
      { mutation_id: newId(), entity: 'wallets', op: 'update', id: w.id, set: { colour: 'red' }, expect: {} },
      { mutation_id: newId(), entity: 'wallets', op: 'update', id: w.id, set: { user_id: newId() }, expect: {} },
      { mutation_id: newId(), entity: 'wallets', op: 'update', id: w.id, set: { name: 'X' }, expect: null },
      { mutation_id: newId(), entity: 'wallets', op: 'update', id: w.id, set: { name: 'X' }, expect: {} },
      { mutation_id: newId(), entity: 'wallets', op: 'update', id: w.id, set: { deleted_at: later() }, expect: { deleted_at: null } },
      { mutation_id: newId(), entity: 'wallets', op: 'create', id: newId(), set: { ...rows.wallet(d.user.userId), server_seq: 1 }, expect: null },
    ];
    const results = await d.pushOk(...bad);
    for (const r of results) expect(r, JSON.stringify(r)).toMatchObject({ status: 'rejected', reason: 'validation' });
    expect(results[0]!.message).toContain('server_seq');
    expect(results[2]!.message).toContain('user_id');
    expect(results[3]!.message).toContain('expect');
    expect(results[4]!.message).toContain('missing name');
    // The rejected mutations show the current row, untouched.
    expect(results[0]!.row).toMatchObject({ id: w.id, server_seq: w.server_seq });
  });

  it('checks the whole row after merging (a transfer keeps its shape)', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const t = await create(d, 'transactions', rows.transaction(d.user.userId, w.id));
    const r = await d.pushOne(buildUpdate('transactions', t, { kind: 'transfer' }, later())!);
    expect(r).toMatchObject({ status: 'rejected', reason: 'validation' });
  });

  it("never touches or shows another user's row (forbidden)", async () => {
    const a = await newDevice();
    const b = await newDevice();
    const w = await create(a, 'wallets', rows.wallet(a.user.userId, { name: 'Private' }));
    const update = await b.pushOne(buildUpdate('wallets', w, { name: 'Hacked' }, later())!);
    expect(update).toMatchObject({ status: 'rejected', reason: 'forbidden', row: null });
    const createSameId = await b.pushOne(buildCreate('wallets', { ...rows.wallet(b.user.userId), id: w.id }));
    expect(createSameId).toMatchObject({ status: 'rejected', reason: 'forbidden', row: null });
    const replay = await b.push([buildCreate('wallets', { ...rows.wallet(b.user.userId), id: w.id }, createSameId.mutation_id)]);
    expect(replay.body.results[0]).toMatchObject({ status: 'rejected', reason: 'forbidden', row: null, replayed: true });
    const own = await a.get('/api/wallets');
    expect(own.body.wallets[0].name).toBe('Private');
  });

  it("a child pointing at another user's parent is deferred, never linked", async () => {
    const a = await newDevice();
    const b = await newDevice();
    const w = await create(a, 'wallets', rows.wallet(a.user.userId));
    const r = await b.pushOne(buildCreate('transactions', rows.transaction(b.user.userId, w.id)));
    expect(r).toMatchObject({ status: 'deferred', reason: 'parent_missing', parent: { entity: 'wallets', id: w.id } });
  });
});

describe('rules across rows (step 5.6)', () => {
  it('a category must match the transaction kind', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const income = await create(d, 'categories', rows.category(d.user.userId, { name: 'Salary2', kind: 'income' }));
    const r = await d.pushOne(buildCreate('transactions', rows.transaction(d.user.userId, w.id, { category_id: income.id })));
    expect(r).toMatchObject({ status: 'rejected', reason: 'rule' });
    expect(r.message).toContain('Salary2');
  });

  it('only checks when the update touches the linked fields', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const cat = await create(d, 'categories', rows.category(d.user.userId));
    const t = await create(d, 'transactions', rows.transaction(d.user.userId, w.id, { category_id: cat.id }));
    // The category is changed to income later (allowed); editing the note still works.
    await d.pushOne(buildUpdate('categories', cat, { kind: 'income' }, later())!);
    const note = await d.pushOne(buildUpdate('transactions', t, { note: 'still fine' }, later())!);
    expect(note.status).toBe('applied');
    const amount = await d.pushOne(buildUpdate('transactions', note.row!, { kind: 'income' }, later())!);
    expect(amount.status).toBe('applied');
    const back = await d.pushOne(buildUpdate('transactions', amount.row!, { kind: 'expense' }, later())!);
    expect(back).toMatchObject({ status: 'rejected', reason: 'rule' });
  });
});

describe('ordering and parents (section 11, rule 8)', () => {
  it('a parent created earlier in the same batch is there for its child', async () => {
    const d = await newDevice();
    const loan = rows.loan(d.user.userId);
    const entry = rows.loanEntry(d.user.userId, loan.id);
    const results = await d.pushOk(buildCreate('loans', loan), buildCreate('loan_entries', entry));
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied']);
  });

  it('a child before its parent is deferred, then applies on the next push', async () => {
    const d = await newDevice();
    const loan = rows.loan(d.user.userId);
    const entryMutation = buildCreate('loan_entries', rows.loanEntry(d.user.userId, loan.id));
    const first = await d.pushOk(entryMutation, buildCreate('loans', loan));
    expect(first[0]).toMatchObject({ status: 'deferred', reason: 'parent_missing', parent: { entity: 'loans', id: loan.id } });
    expect(first[1]!.status).toBe('applied');
    const again = await d.pushOne(entryMutation);
    expect(again.status).toBe('applied');
    expect(again.replayed).toBeUndefined();
  });

  it('an update for a row the server does not have yet is deferred (row_missing)', async () => {
    const d = await newDevice();
    const w = rows.wallet(d.user.userId);
    const update = buildUpdate('wallets', { ...w, server_seq: 0 }, { name: 'Renamed' }, later())!;
    expect(await d.pushOne(update)).toMatchObject({ status: 'deferred', reason: 'row_missing' });
    await create(d, 'wallets', w);
    expect((await d.pushOne(update)).status).toBe('applied');
  });

  it('a new entry under a deleted parent restores the parent, walking up', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const loan = await create(d, 'loans', rows.loan(d.user.userId, { wallet_id: w.id }));
    const delLoan = await d.pushOne(buildDelete('loans', loan, later()));
    const delWallet = await d.pushOne(buildDelete('wallets', w, later()));
    expect([delLoan.status, delWallet.status]).toEqual(['applied', 'applied']);

    const r = await d.pushOne(buildCreate('loan_entries', rows.loanEntry(d.user.userId, loan.id, { wallet_id: w.id })));
    expect(r.status).toBe('applied');
    expect(r.restored).toEqual([
      { entity: 'wallets', id: w.id },
      { entity: 'loans', id: loan.id },
    ]);
    const pulled = await d.pullAll();
    const latest = new Map(pulled.changes.map((c) => [c.row.id, c.row]));
    expect(latest.get(loan.id)!.deleted_at).toBeNull();
    expect(latest.get(w.id)!.deleted_at).toBeNull();
    // The restored parents got new numbers, before the entry's own.
    expect(latest.get(w.id)!.server_seq).toBeLessThan(latest.get(loan.id)!.server_seq);
    expect(latest.get(loan.id)!.server_seq).toBeLessThan(r.row!.server_seq);
  });

  it('a deleted child does not bring its parent back', async () => {
    const d = await newDevice();
    const loan = await create(d, 'loans', rows.loan(d.user.userId));
    await d.pushOne(buildDelete('loans', loan, later()));
    const r = await d.pushOne(buildCreate('loan_entries', rows.loanEntry(d.user.userId, loan.id, { deleted_at: later() })));
    expect(r.status).toBe('applied');
    expect(r.restored).toBeUndefined();
  });

  it('a rejected create leaves the restore unwritten', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const income = await create(d, 'categories', rows.category(d.user.userId, { kind: 'income' }));
    await d.pushOne(buildDelete('wallets', w, later()));
    const seq = await counter(d.user.userId);
    const r = await d.pushOne(buildCreate('transactions', rows.transaction(d.user.userId, w.id, { category_id: income.id })));
    expect(r).toMatchObject({ status: 'rejected', reason: 'rule' });
    expect(await counter(d.user.userId)).toBe(seq);
  });
});

describe('restore and delete', () => {
  it('restore with changes (E2b choice) applies and checks parents', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const t = await create(d, 'transactions', rows.transaction(d.user.userId, w.id));
    const del = await d.pushOne(buildDelete('transactions', t, later()));
    await d.pushOne(buildDelete('wallets', w, later()));
    const r = await d.pushOne(buildRestore('transactions', del.row!, later(), { amount_minor: 12000 }));
    expect(r.status).toBe('applied');
    expect(r.row).toMatchObject({ deleted_at: null, amount_minor: 12000 });
    expect(r.restored).toEqual([{ entity: 'wallets', id: w.id }]);
  });

  it('a plain restore is not blocked by a rule its links did not change', async () => {
    const d = await newDevice();
    const w = await create(d, 'wallets', rows.wallet(d.user.userId));
    const cat = await create(d, 'categories', rows.category(d.user.userId));
    const t = await create(d, 'transactions', rows.transaction(d.user.userId, w.id, { category_id: cat.id }));
    const del = await d.pushOne(buildDelete('transactions', t, later()));
    await d.pushOne(buildUpdate('categories', cat, { kind: 'income' }, later())!);
    expect((await d.pushOne(buildRestore('transactions', del.row!, later()))).status).toBe('applied');
  });
});

describe('display fields (rule 4)', () => {
  it('the later change to arrive wins, without a conflict', async () => {
    const user = await signIn(server);
    const phone = new Device(server, user, 'android');
    const web = new Device(server, user, 'web');
    const w = await create(phone, 'wallets', rows.wallet(user.userId, { color: '#0000ff' }));
    const a = await web.pushOne(buildUpdate('wallets', w, { color: '#ff0000', sort_order: 2 }, later())!);
    const b = await phone.pushOne(buildUpdate('wallets', w, { color: '#00ff00' }, later())!);
    expect([a.status, b.status]).toEqual(['applied', 'applied']);
    expect(b.row).toMatchObject({ color: '#00ff00', sort_order: 2 });
  });

  it('archiving a loan is display-only; changing its principal is not', async () => {
    const user = await signIn(server);
    const phone = new Device(server, user);
    const web = new Device(server, user, 'web');
    const loan = await create(phone, 'loans', rows.loan(user.userId));
    expect((await web.pushOne(buildUpdate('loans', loan, { principal_minor: 1 }, later())!)).status).toBe('applied');
    expect((await phone.pushOne(buildUpdate('loans', loan, { archived_at: later() }, later())!)).status).toBe('applied');
    const c = await phone.pushOne(buildUpdate('loans', loan, { principal_minor: 2 }, later())!);
    expect(c).toMatchObject({ status: 'conflict', reason: 'edit_edit', fields: ['principal_minor'] });
  });
});

describe('whole-request answers (section 5)', () => {
  it('400 for a bad shape or more than 100 mutations', async () => {
    const d = await newDevice();
    expect((await d.push([], { schema_version: 'one' })).status).toBe(400);
    expect((await d.push([{ entity: 'wallets' } as unknown as MutationBody])).status).toBe(400);
    const many = Array.from({ length: MAX_BATCH + 1 }, () => buildCreate('wallets', rows.wallet(d.user.userId)));
    const r = await d.push(many);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('bad_request');
  });

  it('accepts exactly 100 mutations', async () => {
    const d = await newDevice();
    const batch = Array.from({ length: MAX_BATCH }, () => buildCreate('wallets', rows.wallet(d.user.userId)));
    expect(await d.pushOk(...batch)).toHaveLength(MAX_BATCH);
  });

  it('413 for a body over 1 MB', async () => {
    const d = await newDevice();
    const r = await call(server, 'POST', '/sync/push', { token: d.user.token, rawBody: `{"x":"${'a'.repeat(1_100_000)}"}` });
    expect(r.status).toBe(413);
    expect(r.body.error).toBe('too_large');
  });

  it('426 for an old app, 409 for another dataset', async () => {
    const d = await newDevice();
    const old = await d.push([], { schema_version: 0 });
    expect(old.status).toBe(426);
    expect(old.body.error).toBe('upgrade_required');
    const moved = await d.push([], { dataset_id: newId() });
    expect(moved.status).toBe(409);
    expect(moved.body.error).toBe('dataset_changed');
    const fresh = await d.push([], { dataset_id: null });
    expect(fresh.status).toBe(200);
    expect(fresh.body.dataset_id).toBe(server.datasetId);
  });

  it("403 when the device ID belongs to another user, and nothing is applied", async () => {
    const a = await newDevice();
    const bUser = await signIn(server);
    await a.pushOk();
    const thief = new Device(server, bUser, 'android', a.id);
    const w = rows.wallet(bUser.userId);
    const r = await thief.push([buildCreate('wallets', w)]);
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('forbidden_device');
    const fresh = new Device(server, bUser);
    const all = await fresh.pullAll();
    expect(all.changes.find((c) => c.row.id === w.id)).toBeUndefined();
  });

  it('the answer carries server_time and dataset_id', async () => {
    const d = await newDevice();
    const r = await d.push([]);
    expect(r.status).toBe(200);
    expect(Date.parse(r.body.server_time)).not.toBeNaN();
    expect(r.body.dataset_id).toBe(server.datasetId);
  });
});
