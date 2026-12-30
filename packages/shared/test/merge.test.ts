import { describe, expect, it } from 'vitest';
import {
  buildCreate,
  buildDelete,
  buildRestore,
  buildUpdate,
  decide,
  isStaleIncoming,
  mFields,
  mergeIncoming,
  sameValue,
} from '../src';

const at = '2026-12-22T05:00:00.000Z';
const later = '2026-12-22T06:00:00.000Z';

// Transaction T from 03-sync.md section 14: expense of 100.00, note "lunch".
const T = {
  id: '0193e111-0000-7000-8000-0000000000e1',
  user_id: '0193e000-0000-7000-8000-00000000000a',
  kind: 'expense',
  wallet_id: '0193e000-0000-7000-8000-0000000000c1',
  to_wallet_id: null,
  category_id: null,
  amount_minor: 10000,
  occurred_on: '2026-12-21',
  note: 'lunch',
  created_at: at,
  updated_at: at,
  deleted_at: null,
};

const W = {
  id: '0193e000-0000-7000-8000-0000000000c1',
  user_id: T.user_id,
  name: 'GCash',
  kind: 'ewallet',
  currency_code: 'PHP',
  opening_balance_minor: 100000,
  icon: 'phone',
  color: 'blue',
  sort_order: 0,
  archived_at: null,
  created_at: at,
  updated_at: at,
  deleted_at: null,
};

describe('decide(): the table in 03-sync.md section 9', () => {
  it('create, no row: applied with every data field', () => {
    const d = decide('transactions', 'create', null, buildCreate('transactions', T).set, null);
    expect(d.kind).toBe('apply');
    if (d.kind === 'apply') expect(d.fields).toEqual(expect.arrayContaining(['amount_minor', 'note', 'deleted_at']));
  });

  it('create, row already there: unchanged', () => {
    expect(decide('transactions', 'create', T, buildCreate('transactions', T).set, null)).toEqual({
      kind: 'unchanged',
    });
  });

  it('update or delete of a row the server does not have: deferred', () => {
    expect(decide('transactions', 'update', null, { note: 'x' }, { note: 'lunch' })).toEqual({
      kind: 'deferred',
      reason: 'row_missing',
    });
  });

  it('update, every field already has the wanted value: unchanged', () => {
    expect(decide('transactions', 'update', T, { amount_minor: 10000, updated_at: later }, { amount_minor: 9000 })).toEqual({
      kind: 'unchanged',
    });
  });

  it('update, nobody else changed the field: applied', () => {
    expect(decide('transactions', 'update', T, { amount_minor: 12000 }, { amount_minor: 10000 })).toEqual({
      kind: 'apply',
      fields: ['amount_minor'],
    });
  });

  it('update, the same M field changed elsewhere: edit_edit conflict', () => {
    const server = { ...T, amount_minor: 13000 };
    expect(decide('transactions', 'update', server, { amount_minor: 12000 }, { amount_minor: 10000 })).toEqual({
      kind: 'conflict',
      reason: 'edit_edit',
      fields: ['amount_minor'],
    });
  });

  it('update, another field changed elsewhere: applied (merge)', () => {
    const server = { ...T, amount_minor: 13000 };
    expect(decide('transactions', 'update', server, { note: 'lunch + coffee' }, { note: 'lunch' })).toEqual({
      kind: 'apply',
      fields: ['note'],
    });
  });

  it('update, a missing expectation for an M field counts as a clash', () => {
    expect(decide('transactions', 'update', T, { note: 'x' }, {})).toMatchObject({ kind: 'conflict' });
  });

  it('one save is one unit: any clash means nothing applies', () => {
    const server = { ...T, amount_minor: 13000 };
    const d = decide(
      'transactions',
      'update',
      server,
      { amount_minor: 12000, note: 'new' },
      { amount_minor: 10000, note: 'lunch' },
    );
    expect(d).toEqual({ kind: 'conflict', reason: 'edit_edit', fields: ['amount_minor'] });
  });

  it('display fields: the later change wins without a conflict', () => {
    const server = { ...W, color: 'red' };
    expect(decide('wallets', 'update', server, { color: 'green' }, { color: 'blue' })).toEqual({
      kind: 'apply',
      fields: ['color'],
    });
  });

  it('update of a row deleted on the server: edit_deleted (or unchanged if display only)', () => {
    const deleted = { ...T, deleted_at: later };
    expect(decide('transactions', 'update', deleted, { amount_minor: 12000 }, { amount_minor: 10000 })).toEqual({
      kind: 'conflict',
      reason: 'edit_deleted',
      fields: ['amount_minor'],
    });
    const deletedWallet = { ...W, deleted_at: later };
    expect(decide('wallets', 'update', deletedWallet, { color: 'green' }, { color: 'blue' })).toEqual({
      kind: 'unchanged',
    });
  });

  it('delete, already deleted: unchanged', () => {
    const del = buildDelete('transactions', T, later);
    expect(decide('transactions', 'delete', { ...T, deleted_at: at }, del.set, del.expect)).toEqual({
      kind: 'unchanged',
    });
  });

  it('delete, an M field changed since the device saw it: delete_edited', () => {
    const del = buildDelete('transactions', T, later);
    expect(decide('transactions', 'delete', { ...T, amount_minor: 13000 }, del.set, del.expect)).toEqual({
      kind: 'conflict',
      reason: 'delete_edited',
      fields: ['amount_minor'],
    });
  });

  it('delete, only a display field changed: applied', () => {
    const del = buildDelete('wallets', W, later);
    expect(decide('wallets', 'delete', { ...W, color: 'red' }, del.set, del.expect)).toEqual({
      kind: 'apply',
      fields: ['deleted_at'],
    });
  });

  it('delete, unchanged row: applied', () => {
    const del = buildDelete('transactions', T, later);
    expect(decide('transactions', 'delete', T, del.set, del.expect)).toEqual({ kind: 'apply', fields: ['deleted_at'] });
  });

  it('restore with changes: applied when the row is still deleted as seen', () => {
    const deleted = { ...T, deleted_at: at };
    const m = buildRestore('transactions', deleted, later, { amount_minor: 12000 });
    expect(decide('transactions', 'update', deleted, m.set, m.expect)).toEqual({
      kind: 'apply',
      fields: ['deleted_at', 'amount_minor'],
    });
  });

  it('restore of a row someone already restored: unchanged', () => {
    const m = buildRestore('transactions', { ...T, deleted_at: at }, later);
    expect(decide('transactions', 'update', T, m.set, m.expect)).toEqual({ kind: 'unchanged' });
  });
});

describe('builders', () => {
  it('buildUpdate sends only real changes with their old values', () => {
    const m = buildUpdate('transactions', T, { amount_minor: 12000, note: 'lunch', server_seq: 9 }, later);
    // 2026-12-28: an amount change also sends and expects the items as they
    // were (FIELD_GROUPS, the pair goes out whole); T has none.
    expect(m?.set).toEqual({ amount_minor: 12000, items: null, updated_at: later });
    expect(m?.expect).toEqual({ amount_minor: 10000, items: null });
    expect(buildUpdate('transactions', T, { note: 'lunch' }, later)).toBeNull();
  });

  it('buildDelete expects every M field', () => {
    const m = buildDelete('transactions', T, later);
    expect(Object.keys(m.expect ?? {}).sort()).toEqual(mFields('transactions').sort());
    expect(m.expect?.deleted_at).toBeNull();
  });

  it('buildCreate carries the whole row except the id', () => {
    const m = buildCreate('transactions', T);
    expect(m.set).not.toHaveProperty('id');
    expect(m.set.user_id).toBe(T.user_id);
    expect(m.expect).toBeNull();
  });
});

describe('pull merge on a device', () => {
  it('keeps pending fields and takes everything else from the server', () => {
    const local = { ...T, note: 'lunch + coffee' };
    const incoming = { ...T, amount_minor: 13000, note: 'server note' };
    expect(mergeIncoming(local, incoming, new Set(['note']))).toEqual({
      ...T,
      amount_minor: 13000,
      note: 'lunch + coffee',
    });
    expect(mergeIncoming(null, incoming, new Set())).toEqual(incoming);
  });

  it('skips revisions already applied', () => {
    expect(isStaleIncoming(1051, 1050)).toBe(true);
    expect(isStaleIncoming(1051, 1051)).toBe(true);
    expect(isStaleIncoming(1037, 1050)).toBe(false);
    expect(isStaleIncoming(null, 1)).toBe(false);
  });

  it('compares deleted_at as set-or-not', () => {
    expect(sameValue('deleted_at', at, later)).toBe(true);
    expect(sameValue('deleted_at', null, later)).toBe(false);
    expect(sameValue('note', undefined, null)).toBe(true);
  });
});
