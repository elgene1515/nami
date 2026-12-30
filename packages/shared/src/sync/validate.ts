// Shape checks for one push mutation (03-sync.md, section 6, step 5.2).
// The server runs this before deciding; devices can run it before queueing.
import {
  CREATE_DEFAULTS,
  ROW_FIELDS,
  validateField,
  validateRow,
  type Entity,
} from '../entities';
import { DATA_FIELDS, IDENTITY_FIELDS, isDisplayField, mFields, withGroupFields } from './fields';
import type { MutationOp } from './merge';

export interface MutationInput {
  entity: Entity;
  op: MutationOp;
  id: string;
  set: Readonly<Record<string, unknown>>;
  expect: Readonly<Record<string, unknown>> | null;
}

export type CleanMutation =
  | { ok: true; set: Record<string, unknown>; expect: Record<string, unknown> | null }
  | { ok: false; errors: string[] };

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function checkExpect(
  entity: Entity,
  expect: Readonly<Record<string, unknown>> | null,
  required: readonly string[],
  errors: string[],
): Record<string, unknown> | null {
  if (expect === null || typeof expect !== 'object') {
    errors.push('expect: required for update and delete');
    return null;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(expect)) {
    if (!DATA_FIELDS[entity].includes(k)) {
      errors.push(`expect.${k}: not a field that can change`);
      continue;
    }
    out[k] = v === undefined ? null : v;
  }
  for (const f of required) if (!has(out, f)) errors.push(`expect: missing ${f}`);
  return out;
}

/**
 * Checks a mutation and returns cleaned values (trimmed text, full row for a create).
 * @param userId when given, a create must belong to this user
 */
export function cleanMutation(m: MutationInput, userId?: string): CleanMutation {
  const errors: string[] = [];
  const { entity } = m;

  if (m.op === 'create') {
    if (m.expect !== null && Object.keys(m.expect).length > 0) errors.push('expect: must be null for a create');
    for (const k of Object.keys(m.set)) {
      if (k === 'id') errors.push('set.id: send the id next to set, not inside it');
      else if (!ROW_FIELDS[entity].includes(k)) errors.push(`set.${k}: unknown field`);
    }
    if (errors.length) return { ok: false, errors };
    const row = { ...CREATE_DEFAULTS[entity], ...m.set, id: m.id };
    const v = validateRow(entity, row);
    if (!v.ok || !v.row) return { ok: false, errors: v.errors ?? ['invalid row'] };
    if (userId !== undefined && v.row.user_id !== userId) {
      return { ok: false, errors: ['set.user_id: must be the signed-in user'] };
    }
    const { id: _id, ...set } = v.row;
    return { ok: true, set, expect: null };
  }

  const set: Record<string, unknown> = {};
  const allowed = m.op === 'delete' ? ['deleted_at', 'updated_at'] : [...DATA_FIELDS[entity], 'updated_at'];
  for (const [k, v] of Object.entries(m.set)) {
    if (IDENTITY_FIELDS.has(k) || k === 'created_at') {
      errors.push(`set.${k}: cannot change`);
      continue;
    }
    if (!allowed.includes(k)) {
      errors.push(`set.${k}: ${ROW_FIELDS[entity].includes(k) ? `not allowed in a ${m.op}` : 'unknown field'}`);
      continue;
    }
    const checked = validateField(entity, k, v);
    if (checked.ok) set[k] = checked.value;
    else errors.push(`set.${checked.error}`);
  }

  let expect: Record<string, unknown> | null = null;
  if (m.op === 'delete') {
    if (!set.deleted_at) errors.push('set.deleted_at: required (the time of the delete)');
    expect = checkExpect(entity, m.expect, mFields(entity).filter((f) => f !== 'deleted_at'), errors);
  } else {
    if (has(set, 'deleted_at') && set.deleted_at !== null) {
      errors.push('set.deleted_at: use op "delete" to delete; an update may only restore (null)');
    }
    const dataFields = Object.keys(set).filter((k) => k !== 'updated_at');
    if (dataFields.length === 0) errors.push('set: nothing to change');
    // FIELD_GROUPS: an amount or items change also says what the device saw of the other one.
    const needExpect = withGroupFields(entity, dataFields).filter((f) => !isDisplayField(entity, f));
    expect = checkExpect(entity, m.expect, needExpect, errors);
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, set, expect };
}
