// save(): batches of at most MAX_BATCH, stops after a problem, readable outcomes.
import { MAX_BATCH, buildCreate, buildUpdate, newId, type MutationBody, type PushResult } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { memoryStore } from '../src/api/session';
import { ConflictStore } from '../src/lib/conflicts';
import { save } from '../src/lib/save';

const at = '2026-12-22T05:00:00.000Z';
const creates = (n: number) => Array.from({ length: n }, () => buildCreate('wallets', { id: newId(), user_id: newId(), name: 'W', created_at: at, updated_at: at }));

function fakeApi(answer: (m: MutationBody, call: number) => PushResult) {
  const batches: MutationBody[][] = [];
  return {
    batches,
    api: {
      push: async (ms: MutationBody[]) => {
        batches.push(ms);
        return ms.map((m) => answer(m, batches.length));
      },
    },
  };
}
const applied = (m: MutationBody): PushResult => ({ mutation_id: m.mutation_id, status: 'applied', row: null });

describe('save', () => {
  it('sends more than MAX_BATCH changes in parts, in order', async () => {
    const ms = creates(MAX_BATCH + 20);
    const { api, batches } = fakeApi(applied);
    const out = await save(api, new ConflictStore(memoryStore(), 'u'), ms);
    expect(out.kind).toBe('saved');
    expect(batches.map((b) => b.length)).toEqual([MAX_BATCH, 20]);
    expect(batches.flat()).toEqual(ms);
  });

  it('stops after a part with a problem and says how many were not sent', async () => {
    const ms = creates(MAX_BATCH + 5);
    const bad = ms[3]!.mutation_id;
    const { api, batches } = fakeApi((m) =>
      m.mutation_id === bad ? { mutation_id: m.mutation_id, status: 'rejected', reason: 'rule', message: 'Not allowed.' } : applied(m),
    );
    const out = await save(api, new ConflictStore(memoryStore(), 'u'), ms);
    expect(batches).toHaveLength(1);
    expect(out).toEqual({ kind: 'rejected', message: 'Not allowed. Other changes in this save went through. 5 later changes were not sent.' });
  });

  it('a single conflicting change: nothing saved, conflict kept', async () => {
    const row = { id: newId(), user_id: newId(), name: 'Cash', updated_at: at };
    const m = buildUpdate('wallets', row, { name: 'Wallet' }, at)!;
    const store = new ConflictStore(memoryStore(), 'u');
    const { api } = fakeApi((x) => ({ mutation_id: x.mutation_id, status: 'conflict', reason: 'edit_edit', fields: ['name'], row: null }));
    const out = await save(api, store, [m]);
    expect(out).toMatchObject({ kind: 'conflict', message: expect.stringContaining('Nothing was saved') });
    expect(store.list()).toHaveLength(1);
  });
});
