// The conflict decision (03-sync.md, section 9) as a pure function.
// The server runs it for every mutation; tests run it for every rule.
import type { Entity } from '../entities';
import { DATA_FIELDS, META_FIELDS, SET_OR_NOT_FIELDS, isDisplayField, mFields, withGroupFields } from './fields';

export const MUTATION_OPS = ['create', 'update', 'delete'] as const;
export type MutationOp = (typeof MUTATION_OPS)[number];

/**
 * edit_edit, edit_deleted and delete_edited come from decide(); has_children
 * from the server's parent check on a delete (03-sync.md, section 9, rule 9).
 */
export type ConflictReason = 'edit_edit' | 'edit_deleted' | 'delete_edited' | 'has_children';

export type Decision =
  | { kind: 'apply'; fields: string[] }
  | { kind: 'unchanged' }
  | { kind: 'conflict'; reason: ConflictReason; fields: string[] }
  | { kind: 'deferred'; reason: 'row_missing' };

type Values = Readonly<Record<string, unknown>>;

/**
 * Field comparison used everywhere: undefined counts as null; deleted_at/archived_at compare as set-or-not.
 * A list (SCHEMA_VERSION 4: a transaction's items) is compared by its content, in order; the keys of
 * each row in any order (jsonb on the server sorts them).
 */
export function sameValue(field: string, a: unknown, b: unknown): boolean {
  const x = a === undefined ? null : a;
  const y = b === undefined ? null : b;
  if (SET_OR_NOT_FIELDS.has(field)) return (x === null) === (y === null);
  return sameJson(x, y);
}

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Plain values by ===; arrays item by item; objects key by key. */
function sameJson(x: unknown, y: unknown): boolean {
  if (x === y) return true;
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false;
  if (Array.isArray(x) || Array.isArray(y)) {
    return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => sameJson(v, y[i]));
  }
  const a = x as Record<string, unknown>;
  const b = y as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => hasOwn(b, k) && sameJson(a[k], b[k]));
}

/** The device's expectation for one field; a missing expectation never matches. */
function expectationHolds(field: string, current: unknown, expect: Values | null): boolean {
  if (!expect || !Object.prototype.hasOwnProperty.call(expect, field)) return false;
  return sameValue(field, current, expect[field]);
}

/**
 * Decides what the server does with one mutation.
 * @param cur    the row as the server has it now (wire form), or null if it does not exist
 * @param set    the values the mutation wants
 * @param expect the values the device last saw (update: changed fields and the rest of their groups; delete: all M fields)
 */
export function decide(
  entity: Entity,
  op: MutationOp,
  cur: Values | null,
  set: Values,
  expect: Values | null,
): Decision {
  if (op === 'create') {
    // An earlier attempt already landed (or the row was created and changed since).
    if (cur) return { kind: 'unchanged' };
    return { kind: 'apply', fields: DATA_FIELDS[entity].filter((f) => f in set) };
  }

  if (!cur) return { kind: 'deferred', reason: 'row_missing' };

  const isDeleted = cur.deleted_at !== null && cur.deleted_at !== undefined;

  if (op === 'delete') {
    if (isDeleted) return { kind: 'unchanged' }; // both deleted
    const edited = mFields(entity).filter(
      (f) => f !== 'deleted_at' && !expectationHolds(f, cur[f], expect),
    );
    if (edited.length) return { kind: 'conflict', reason: 'delete_edited', fields: edited };
    return { kind: 'apply', fields: ['deleted_at'] };
  }

  // update (a restore is an update with deleted_at: null)
  const differing = Object.keys(set).filter(
    (f) => !META_FIELDS.has(f) && !sameValue(f, cur[f], set[f]),
  );
  if (differing.length === 0) return { kind: 'unchanged' };

  if (isDeleted && !Object.prototype.hasOwnProperty.call(set, 'deleted_at')) {
    const meaningful = differing.filter((f) => !isDisplayField(entity, f));
    if (meaningful.length) return { kind: 'conflict', reason: 'edit_deleted', fields: meaningful };
    return { kind: 'unchanged' };
  }

  const clashing = differing.filter(
    (f) => !isDisplayField(entity, f) && !expectationHolds(f, cur[f], expect),
  );
  // FIELD_GROUPS (SCHEMA_VERSION 4): a field of a group this update changes but
  // does not send (the items when only the amount changes, or the other way
  // round) must still be as the device saw it. Devices always expect the whole
  // group, cleanMutation requires it, and the server fills it in for a change an
  // older app queued (push.ts, withAddedFieldDefaults); a bare decide() call
  // without that expectation is checked as before.
  for (const f of withGroupFields(entity, differing)) {
    if (hasOwn(set, f) || !expect || !hasOwn(expect, f)) continue;
    if (!expectationHolds(f, cur[f], expect)) clashing.push(f);
  }
  if (clashing.length) return { kind: 'conflict', reason: 'edit_edit', fields: clashing };
  return { kind: 'apply', fields: differing };
}

/**
 * Pull merge on a device (03-sync.md, section 7): take the server's value for every
 * field except the ones this device still has pending in its outbox.
 */
export function mergeIncoming<T extends Values>(
  local: T | null,
  incoming: T,
  pendingFields: ReadonlySet<string>,
): T {
  if (!local) return { ...incoming };
  const out: Record<string, unknown> = { ...local };
  for (const [k, v] of Object.entries(incoming)) {
    if (!pendingFields.has(k)) out[k] = v;
  }
  return out as T;
}

/** A pulled row is skipped when the device already applied that revision or a newer one. */
export function isStaleIncoming(localSyncedSeq: number | null | undefined, incomingSeq: number): boolean {
  return localSyncedSeq !== null && localSyncedSeq !== undefined && localSyncedSeq >= incomingSeq;
}
