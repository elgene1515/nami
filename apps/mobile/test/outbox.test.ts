// The phone's local save rules (03-sync.md, section 3) and the batch/freeze
// steps of the push (section 4), on the test SQLite. No server involved.
import { DATA_FIELDS, ENTITIES, ROW_FIELDS, mFields, newId } from '@nami/shared';
import { getTableColumns } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { getRow, insertRow } from '../src/db/rows';
import * as schema from '../src/db/schema';
import type { Db } from '../src/db/types';
import { deleteCategoryWithMove, deleteLoanWithEntries } from '../src/repo/actions';
import { SaveError, createLocal, deleteLocal, restoreLocal, updateLocal } from '../src/repo/outbox';
import { entriesOf } from '../src/repo/status';
import { buildBatch, freezeBatch } from '../src/sync/push';
import { now } from './phone';
import { openTestDb } from './sqlite-node';

const USER = newId();
let db: Db;
beforeEach(async () => {
  db = await openTestDb();
});

const walletValues = { name: 'Cash', kind: 'cash', opening_balance_minor: 10000 };

/** A wallet that came from the server (synced, seq 5). */
function syncedWallet(): string {
  const id = newId();
  const at = now();
  insertRow(db, 'wallets', {
    id,
    user_id: USER,
    name: 'Bank',
    kind: 'bank',
    currency_code: 'PHP',
    opening_balance_minor: 500,
    icon: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    created_at: at,
    updated_at: at,
    deleted_at: null,
    sync_status: 'synced',
    synced_seq: 5,
  });
  return id;
}

describe('schema contract', () => {
  it('every synced table has exactly the wire fields plus sync_status and synced_seq', () => {
    for (const e of ENTITIES) {
      const cols = Object.keys(getTableColumns(schema.SYNCED_TABLES[e])).sort();
      expect(cols, e).toEqual([...ROW_FIELDS[e], 'sync_status', 'synced_seq'].sort());
    }
  });

  it('the CHECK rules match the shared contract (a transfer needs another wallet and no category)', () => {
    const a = createLocal(db, 'wallets', USER, walletValues, now());
    expect(() =>
      createLocal(db, 'transactions', USER, { kind: 'transfer', wallet_id: a.id, to_wallet_id: a.id, amount_minor: 100, occurred_on: '2026-12-22' }, now()),
    ).toThrow(SaveError);
    expect(entriesOf(db, a.id)).toHaveLength(1);
  });
});

describe('create, update, delete, restore (section 3)', () => {
  it('a create writes the row as pending and one create entry with every field', () => {
    const w = createLocal(db, 'wallets', USER, walletValues, now());
    expect(w).toMatchObject({ sync_status: 'pending', synced_seq: null, deleted_at: null, currency_code: 'PHP' });
    const [e] = entriesOf(db, w.id);
    expect(e).toMatchObject({ op: 'create', expect: null, attempts: 0, state: 'queued', sent_body: null });
    expect(e!.fields).toEqual([...DATA_FIELDS.wallets]);
  });

  it('an invalid row is refused and nothing is written', () => {
    expect(() => createLocal(db, 'wallets', USER, { ...walletValues, name: '' }, now())).toThrow(SaveError);
    expect(db.select().from(schema.outbox).all()).toHaveLength(0);
    expect(db.select().from(schema.wallets).all()).toHaveLength(0);
  });

  it('an edit of an unsent create adds nothing (the create sends the row as it is at send time)', () => {
    const w = createLocal(db, 'wallets', USER, walletValues, now());
    expect(updateLocal(db, 'wallets', w.id, { name: 'Wallet' }, now())).toBe(true);
    expect(entriesOf(db, w.id)).toHaveLength(1);
    expect(getRow(db, 'wallets', w.id)!.name).toBe('Wallet');
  });

  it('an edit of a synced row queues only the changed fields, expecting the old values; no change queues nothing', () => {
    const id = syncedWallet();
    expect(updateLocal(db, 'wallets', id, { name: 'Bank', opening_balance_minor: 500 }, now())).toBe(false);
    expect(entriesOf(db, id)).toHaveLength(0);
    updateLocal(db, 'wallets', id, { name: 'Savings', opening_balance_minor: 500 }, now());
    const [e] = entriesOf(db, id);
    expect(e).toMatchObject({ op: 'update', fields: ['name'], expect: { name: 'Bank' } });
    expect(getRow(db, 'wallets', id)!.sync_status).toBe('pending');
  });

  it('a second edit merges into the unsent update: new fields added, first expectations kept', () => {
    const id = syncedWallet();
    updateLocal(db, 'wallets', id, { name: 'Savings' }, now());
    updateLocal(db, 'wallets', id, { name: 'Savings 2', opening_balance_minor: 900 }, now());
    const entries = entriesOf(db, id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ fields: ['name', 'opening_balance_minor'], expect: { name: 'Bank', opening_balance_minor: 500 } });
  });

  it('the freeze rule: once sent, an entry never changes; a new edit gets a new entry', () => {
    const id = syncedWallet();
    updateLocal(db, 'wallets', id, { name: 'Savings' }, now());
    const [body] = freezeBatch(db, buildBatch(db, new Set()), now());
    expect(body).toMatchObject({ op: 'update', set: { name: 'Savings' }, expect: { name: 'Bank' } });
    updateLocal(db, 'wallets', id, { name: 'Savings 2' }, now());
    const entries = entriesOf(db, id);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ attempts: 1, fields: ['name'] });
    expect((entries[0]!.sent_body as { set: { name: string } }).set.name).toBe('Savings');
    expect(entries[1]).toMatchObject({ attempts: 0, fields: ['name'], expect: { name: 'Savings' } });
    // A second freeze of the same entry sends the same body again.
    const [again] = freezeBatch(db, buildBatch(db, new Set()), now());
    expect(again).toEqual(body);
    expect(entriesOf(db, id)[0]!.attempts).toBe(2);
  });

  it('deleting a row that never left the phone removes the row and its entry', () => {
    const w = createLocal(db, 'wallets', USER, walletValues, now());
    expect(deleteLocal(db, 'wallets', w.id, now())).toBe(true);
    expect(getRow(db, 'wallets', w.id)).toBeUndefined();
    expect(entriesOf(db, w.id)).toHaveLength(0);
  });

  it('deleting a synced row queues a delete expecting every M field, with deleted_at null', () => {
    const id = syncedWallet();
    deleteLocal(db, 'wallets', id, now());
    const [e] = entriesOf(db, id);
    expect(e).toMatchObject({ op: 'delete', fields: ['deleted_at'] });
    expect(Object.keys(e!.expect!).sort()).toEqual(mFields('wallets').sort());
    expect(e!.expect).toMatchObject({ name: 'Bank', opening_balance_minor: 500, deleted_at: null });
    expect(getRow(db, 'wallets', id)!.deleted_at).not.toBeNull();
  });

  it('a row with live children is not deleted (like the server, rule 9)', () => {
    const id = syncedWallet();
    createLocal(db, 'transactions', USER, { kind: 'expense', wallet_id: id, amount_minor: 100, occurred_on: '2026-12-22' }, now());
    expect(() => deleteLocal(db, 'wallets', id, now())).toThrow(/still has 1 entry/);
    expect(entriesOf(db, id)).toHaveLength(0);
  });

  it('restore: an unsent delete is taken out; after a sent delete, an update of deleted_at expecting the delete time', () => {
    const id = syncedWallet();
    deleteLocal(db, 'wallets', id, now());
    expect(restoreLocal(db, 'wallets', id, now())).toBe(true);
    expect(entriesOf(db, id)).toHaveLength(0);
    expect(getRow(db, 'wallets', id)!.deleted_at).toBeNull();

    deleteLocal(db, 'wallets', id, now());
    const deletedAt = getRow(db, 'wallets', id)!.deleted_at;
    freezeBatch(db, buildBatch(db, new Set()), now());
    restoreLocal(db, 'wallets', id, now());
    const entries = entriesOf(db, id);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ op: 'update', fields: ['deleted_at'], expect: { deleted_at: deletedAt } });
  });
});

describe('the batch (section 4, step 2)', () => {
  it('takes the oldest entry of each row, stops at a later entry of a row it already has, and skips entries deferred in this run', () => {
    const a = syncedWallet();
    const b = syncedWallet();
    const c = syncedWallet();
    updateLocal(db, 'wallets', c, { name: 'C1' }, now());
    updateLocal(db, 'wallets', a, { name: 'A1' }, now());
    freezeBatch(db, buildBatch(db, new Set()), now()); // C1 and A1 sent, answers pending
    updateLocal(db, 'wallets', a, { name: 'A2' }, now());
    updateLocal(db, 'wallets', b, { name: 'B1' }, now());
    // C1, A1, then A2 waits for A1, and B1 (queued after A2) waits with it.
    const batch = buildBatch(db, new Set());
    expect(batch.map((e) => [e.row_id, e.fields])).toEqual([
      [c, ['name']],
      [a, ['name']],
    ]);
    expect(batch[1]!.attempts).toBe(1);
    // A1 deferred in this run: the rest of row a is skipped, B1 goes.
    const skipped = buildBatch(db, new Set([batch[1]!.mutation_id]));
    expect(skipped.map((e) => e.row_id)).toEqual([c, b]);
  });
});

describe('saves of several rows', () => {
  it('a loan delete queues its entry deletes before the loan delete, in one go', () => {
    const w = syncedWallet();
    const loan = createLocal(db, 'loans', USER, { direction: 'lent', counterparty_name: 'Friend', principal_minor: 5000, wallet_id: w, started_on: '2026-12-20' }, now());
    freezeBatch(db, buildBatch(db, new Set()), now()); // the loan's create left the phone
    const e1 = createLocal(db, 'loan_entries', USER, { loan_id: loan.id, kind: 'charge', amount_minor: 100, occurred_on: '2026-12-21' }, now());
    freezeBatch(db, buildBatch(db, new Set()), now());
    expect(deleteLoanWithEntries(db, loan.id, now())).toBe(1);
    const ops = db
      .select()
      .from(schema.outbox)
      .all()
      .map((e) => `${e.entity}:${e.op}`);
    expect(ops).toEqual(['loans:create', 'loan_entries:create', 'loan_entries:delete', 'loans:delete']);
    expect(getRow(db, 'loan_entries', e1.id)!.deleted_at).not.toBeNull();
  });

  it('a category delete moves its transactions first; ones of the other kind go to No category', () => {
    const w = syncedWallet();
    const food = createLocal(db, 'categories', USER, { name: 'Food', kind: 'expense' }, now());
    const snacks = createLocal(db, 'categories', USER, { name: 'Snacks', kind: 'expense' }, now());
    const t1 = createLocal(db, 'transactions', USER, { kind: 'expense', wallet_id: w, category_id: food.id, amount_minor: 100, occurred_on: '2026-12-22' }, now());
    // The category's kind was changed after t1 was added; t2 is an income in it.
    updateLocal(db, 'categories', food.id, { kind: 'income' }, now());
    const t2 = createLocal(db, 'transactions', USER, { kind: 'income', wallet_id: w, category_id: food.id, amount_minor: 100, occurred_on: '2026-12-22' }, now());
    expect(() => deleteCategoryWithMove(db, food.id, snacks.id, now())).toThrow(/income category/);
    updateLocal(db, 'categories', food.id, { kind: 'expense' }, now());
    expect(deleteCategoryWithMove(db, food.id, snacks.id, now())).toEqual({ moved: 2, uncategorized: 1, limitsMoved: 0, limitsDeleted: 0 });
    expect(getRow(db, 'transactions', t1.id)!.category_id).toBe(snacks.id);
    expect(getRow(db, 'transactions', t2.id)!.category_id).toBeNull();
    expect(getRow(db, 'categories', food.id)).toBeUndefined(); // never left the phone
  });
});
