// Builders for push mutations, so web and phone create them the same way.
import { ROW_FIELDS, type Entity } from '../entities';
import { newId } from '../ids';
import { DATA_FIELDS, mFields, withGroupFields } from './fields';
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
 * The new value of each changed field, and the value the device saw
 * (`expect`). The other fields of a group they touch (FIELD_GROUPS: a
 * transaction's amount and items) go along, as the device saw them: a change
 * of those on another device meanwhile is an edit_edit conflict (decide), and
 * the conflict's "mine" then holds the whole pair, so "Keep mine" sends it
 * again as one consistent change (Garp's early check, F1).
 */
function changeOf(entity: Entity, before: Row, patch: Readonly<Record<string, unknown>>, changed: string[], set: Record<string, unknown>, expect: Record<string, unknown>): void {
  for (const f of withGroupFields(entity, changed)) {
    set[f] = (changed.includes(f) ? patch[f] : before[f]) ?? null;
    expect[f] = before[f] ?? null;
  }
}

/**
 * Update: the fields that really change, plus the rest of their groups, with
 * the values the device saw before (`expect`). Returns null when nothing changes.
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
  changeOf(entity, before, patch, fields, set, expect);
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
  const changed = Object.keys(patch).filter(
    (f) => DATA_FIELDS[entity].includes(f) && f !== 'deleted_at' && !sameValue(f, before[f], patch[f]),
  );
  changeOf(entity, before, patch, changed, set, expect);
  return { mutation_id: mutationId, entity, op: 'update', id: before.id, set, expect };
}
