import { buildDelete, buildUpdate, newId, type PushResult, type ServerRow } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { memoryStore } from '../src/api/session';
import { ConflictStore, conflictFromResult, keepMine, resolveKeepMine, type WebConflict } from '../src/lib/conflicts';

const at = '2026-12-22T05:00:00.000Z';
const T = {
  id: newId(),
  user_id: newId(),
  kind: 'expense',
  wallet_id: newId(),
  to_wallet_id: null,
  category_id: null,
  amount_minor: 10000,
  occurred_on: '2026-12-21',
  note: 'lunch',
  created_at: at,
  updated_at: at,
  deleted_at: null,
};
const server = (patch: Record<string, unknown> = {}): ServerRow => ({ ...T, server_seq: 50, ...patch }) as ServerRow;

function conflict(reason: WebConflict['reason'], mine: Record<string, unknown>, srv: ServerRow): WebConflict {
  return { key: newId(), entity: 'transactions', row_id: T.id, reason, fields: ['amount_minor'], mine, server: srv, at };
}

describe('conflictFromResult', () => {
  it('keeps what this browser wanted and the server row; ignores other answers', () => {
    const m = buildUpdate('transactions', T, { amount_minor: 12000 }, at)!;
    const r: PushResult = { mutation_id: m.mutation_id, status: 'conflict', reason: 'edit_edit', fields: ['amount_minor'], row: server({ amount_minor: 13000 }) };
    expect(conflictFromResult(m, r, at)).toMatchObject({ key: m.mutation_id, reason: 'edit_edit', mine: { amount_minor: 12000 }, server: { amount_minor: 13000 } });
    expect(conflictFromResult(m, { ...r, status: 'applied' }, at)).toBeNull();
    const d = buildDelete('transactions', T, at);
    expect(conflictFromResult(d, { ...r, mutation_id: d.mutation_id, reason: 'delete_edited' }, at)?.mine).toEqual({});
  });
});

describe('resolveKeepMine', () => {
  it('edit_edit: update expecting the server values', () => {
    const m = resolveKeepMine(conflict('edit_edit', { amount_minor: 12000 }, server({ amount_minor: 13000 })), at)!;
    expect(m).toMatchObject({ op: 'update', set: { amount_minor: 12000 }, expect: { amount_minor: 13000 } });
  });

  it('edit_deleted: restore with my changes', () => {
    const m = resolveKeepMine(conflict('edit_deleted', { amount_minor: 12000 }, server({ deleted_at: at })), at)!;
    expect(m).toMatchObject({ op: 'update', set: { deleted_at: null, amount_minor: 12000 }, expect: { deleted_at: at, amount_minor: 10000 } });
  });

  it('delete_edited: delete expecting the current values', () => {
    const m = resolveKeepMine(conflict('delete_edited', {}, server({ amount_minor: 13000 })), at)!;
    expect(m).toMatchObject({ op: 'delete', expect: { amount_minor: 13000, deleted_at: null } });
  });

  it('has_children: archive it instead (once)', () => {
    const loan = { id: newId(), user_id: newId(), direction: 'lent', counterparty_name: 'Friend', principal_minor: 100, wallet_id: null, started_on: '2026-12-01', due_on: null, terms_note: null, archived_at: null, created_at: at, updated_at: at, deleted_at: null, server_seq: 9 } as unknown as ServerRow;
    const c: WebConflict = { key: newId(), entity: 'loans', row_id: loan.id, reason: 'has_children', fields: [], mine: {}, server: loan, message: 'Not deleted: it still has 1 loan entry (added on another device).', at };
    expect(resolveKeepMine(c, '2026-12-22T06:00:00.000Z')).toMatchObject({ op: 'update', set: { archived_at: '2026-12-22T06:00:00.000Z' } });
    expect(resolveKeepMine({ ...c, server: { ...loan, archived_at: at } as ServerRow }, at)).toBeNull();
  });

  it('nothing to send when the server already has my values or no row', () => {
    expect(resolveKeepMine(conflict('edit_edit', { amount_minor: 13000 }, server({ amount_minor: 13000 })), at)).toBeNull();
    expect(resolveKeepMine({ ...conflict('edit_edit', {}, server()), server: null }, at)).toBeNull();
  });
});

describe('ConflictStore', () => {
  it('persists per user, replaces an older conflict of the same row, notifies', () => {
    const storage = memoryStore();
    const store = new ConflictStore(storage, 'u1');
    let calls = 0;
    const off = store.subscribe(() => calls++);
    const a = conflict('edit_edit', { amount_minor: 1 }, server());
    const b = conflict('edit_edit', { amount_minor: 2 }, server());
    store.add(a);
    store.add(b);
    expect(store.list().map((c) => c.key)).toEqual([b.key]);
    expect(new ConflictStore(storage, 'u1').list()).toHaveLength(1);
    expect(new ConflictStore(storage, 'u2').list()).toHaveLength(0);
    store.remove(b.key);
    off();
    store.clear();
    expect(calls).toBe(3);
  });
});

describe('ConflictStore across tabs', () => {
  it('a change in one tab does not wipe a conflict saved by another', () => {
    const storage = memoryStore();
    const tabA = new ConflictStore(storage, 'u1');
    const tabB = new ConflictStore(storage, 'u1');
    expect(tabB.list()).toHaveLength(0); // tab B has read (and cached) the empty list
    const x = { ...conflict('edit_edit', { amount_minor: 1 }, server()), row_id: newId() };
    const y = { ...conflict('edit_edit', { amount_minor: 2 }, server()), row_id: newId() };
    tabA.add(x);
    tabB.add(y);
    expect(new ConflictStore(storage, 'u1').list().map((c) => c.key).sort()).toEqual([x.key, y.key].sort());
    let told = 0;
    tabA.subscribe(() => told++);
    tabA.reload();
    expect(told).toBe(1);
    expect(tabA.list()).toHaveLength(2);
  });
});

describe('keepMine', () => {
  it('a fresh conflict replaces the old one, with my values kept', async () => {
    const store = new ConflictStore(memoryStore(), 'u1');
    const c = conflict('edit_edit', { amount_minor: 12000 }, server({ amount_minor: 13000 }));
    store.add(c);
    const out = await keepMine(
      async (ms) => [{ mutation_id: ms[0]!.mutation_id, status: 'conflict', reason: 'edit_edit', fields: ['amount_minor'], row: server({ amount_minor: 14000, server_seq: 60 }) }],
      store,
      c,
      at,
    );
    expect(out.kind).toBe('conflict_again');
    const [now] = store.list();
    expect(now).toMatchObject({ mine: { amount_minor: 12000 }, server: { amount_minor: 14000 } });
    expect(now!.key).not.toBe(c.key);
  });

  it('a rejection keeps the conflict and says why', async () => {
    const store = new ConflictStore(memoryStore(), 'u1');
    const c = conflict('edit_edit', { amount_minor: 12000 }, server({ amount_minor: 13000 }));
    store.add(c);
    const out = await keepMine(async (ms) => [{ mutation_id: ms[0]!.mutation_id, status: 'rejected', reason: 'rule', message: 'nope' }], store, c, at);
    expect(out).toEqual({ kind: 'failed', message: 'nope' });
    expect(store.list()).toHaveLength(1);
  });
});
