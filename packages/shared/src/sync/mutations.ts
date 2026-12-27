// Builders for push mutations, so web and phone create them the same way.
import { ROW_FIELDS, type Entity } from '../entities';
import { newId } from '../ids';
import { DATA_FIELDS, mFields } from './fields';
import { sameValue, type MutationOp } from './merge';

export interface MutationBody {
  mutation_id: string;
  entity: Entity;
  op: MutationOp;
  id: string;
  set: Record<string, unknown>;
  expect: Record<string, unknown> | null;
}

type Row = Readonly<Record<string, unknown>> & { id: string };

/** Create: the whole row (every wire field except id, which travels separately). */
export function buildCreate(entity: Entity, row: Row, mutationId: string = newId()): MutationBody {
  const set: Record<string, unknown> = {};
  for (const f of ROW_FIELDS[entity]) {
    if (f !== 'id' && f in row) set[f] = row[f];
  }
  return { mutation_id: mutationId, entity, op: 'create', id: row.id, set, expect: null };
}

/**
 * Update: only the fields that really change, with the values the device saw
 * before (`expect`). Returns null when nothing changes.
 */
export function buildUpdate(
  entity: Entity,
  before: Row,
  patch: Readonly<Record<string, unknown>>,
  updatedAt: string,
  mutationId: string = newId(),
): MutationBody | null {
  const fields = Object.keys(patch).filter(
    (f) => DATA_FIELDS[entity].includes(f) && f !== 'deleted_at' && !sameValue(f, before[f], patch[f]),
  );
  if (fields.length === 0) return null;
  const set: Record<string, unknown> = { updated_at: updatedAt };
  const expect: Record<string, unknown> = {};
  for (const f of fields) {
    set[f] = patch[f] ?? null;
    expect[f] = before[f] ?? null;
  }
  return { mutation_id: mutationId, entity, op: 'update', id: before.id, set, expect };
}

/** Delete: sets deleted_at, expecting every money/meaning field to be as the device saw it. */
export function buildDelete(
  entity: Entity,
  before: Row,
  deletedAt: string,
  mutationId: string = newId(),
): MutationBody {
  const expect: Record<string, unknown> = {};
  for (const f of mFields(entity)) expect[f] = f === 'deleted_at' ? null : (before[f] ?? null);
  return {
    mutation_id: mutationId,
    entity,
    op: 'delete',
    id: before.id,
    set: { deleted_at: deletedAt, updated_at: deletedAt },
    expect,
  };
}

/** Restore (undo a delete), optionally with changes ("Restore with my changes"). */
export function buildRestore(
  entity: Entity,
  before: Row,
  updatedAt: string,
  patch: Readonly<Record<string, unknown>> = {},
  mutationId: string = newId(),
): MutationBody {
  const set: Record<string, unknown> = { deleted_at: null, updated_at: updatedAt };
  const expect: Record<string, unknown> = { deleted_at: before.deleted_at ?? null };
  for (const [f, v] of Object.entries(patch)) {
    if (!DATA_FIELDS[entity].includes(f) || f === 'deleted_at' || sameValue(f, before[f], v)) continue;
    set[f] = v ?? null;
    expect[f] = before[f] ?? null;
  }
  return { mutation_id: mutationId, entity, op: 'update', id: before.id, set, expect };
}
