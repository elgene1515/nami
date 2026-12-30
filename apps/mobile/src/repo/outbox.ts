// Saving on the phone (03-sync.md, section 3). Screens never write tables
// directly: every save goes through here, which writes the row and its outbox
// entry in one SQLite transaction, so a crash can never leave one without the other.
import { CHILDREN, CREATE_DEFAULTS, DATA_FIELDS, FIELD_GROUPS, REFERENCES, mFields, newId, sameValue, validateRow, withGroupFields, type Entity } from '@nami/shared';
import { eq, sql } from 'drizzle-orm';
import { deleteRowForGood, getRow, insertRow, listRows, updateRow, wireOf } from '../db/rows';
import { outbox, sync_conflicts } from '../db/schema';
import type { LocalRow, Q } from '../db/types';
import { entriesOf, heldCreate, refreshStatus, type OutboxEntry } from './status';

export class SaveError extends Error {
  constructor(
    message: string,
    readonly errors: string[] = [],
  ) {
    super(message);
  }
}

type Values = Record<string, unknown>;

/**
 * Fields checked together (the shared row rules and the server's rules across
 * rows: a transfer's two wallets and no category, a category of the same kind,
 * a payment's wallet, the same currency). When an edit sheet changes one of
 * them, the others go out as the form shows them too, so the row that is
 * checked is the one the user saw; if another device changed one meanwhile,
 * the server answers edit_edit instead of the phone refusing a save it cannot
 * explain.
 */
const LINKED: Partial<Record<Entity, readonly string[]>> = {
  transactions: ['kind', 'wallet_id', 'to_wallet_id', 'category_id'],
  stash_movements: ['kind', 'stash_id', 'wallet_id'],
  loans: ['direction', 'wallet_id', 'currency_code'],
  loan_entries: ['kind', 'loan_id', 'wallet_id'],
  // Stage 5: the period and its dates are checked together; the category must be an expense one.
  spending_limits: ['period', 'starts_on', 'ends_on', 'category_id'],
};

/** The shared contract check (same rules as the server); returns the cleaned row. */
function checked(entity: Entity, row: Values): Values {
  const r = validateRow(entity, wireOf(entity, row));
  if (!r.ok || !r.row) throw new SaveError(r.errors?.[0] ?? 'This record is not valid.', r.errors ?? []);
  return r.row;
}

/**
 * A record whose create the server refused waits in Sync issues and is not on
 * the server. A new link to it could never sync (and "Discard" would leave it
 * pointing at nothing), so it is refused until the user resolves that issue.
 * `fields`: only these links are checked (an update); all of them for a create.
 */
function refuseHeldParent(db: Q, entity: Entity, row: Values, fields?: readonly string[]): void {
  for (const r of REFERENCES[entity]) {
    if (fields && !fields.includes(r.field)) continue;
    const id = row[r.field];
    if (typeof id === 'string' && heldCreate(db, id)) {
      throw new SaveError('It uses a record the server refused. Open Sync issues and choose Try again or Discard for that record first.');
    }
  }
}

function pick(values: Values, fields: readonly string[]): Values {
  const out: Values = {};
  for (const f of fields) out[f] = values[f] ?? null;
  return out;
}

function addEntry(db: Q, e: Pick<OutboxEntry, 'entity' | 'row_id' | 'op' | 'fields' | 'expect'>, now: string): void {
  db.insert(outbox).values({ ...e, mutation_id: newId(), created_at: now }).run();
}

function newest(db: Q, rowId: string): OutboxEntry | undefined {
  return entriesOf(db, rowId).at(-1);
}

/** Live rows that point at this row (03-sync.md, section 9, rule 9). */
export function liveChildren(db: Q, entity: Entity, id: string): number {
  let n = 0;
  for (const c of CHILDREN[entity]) {
    n += listRows(db, c.entity, sql`${sql.identifier(c.field)} = ${id} AND deleted_at IS NULL`).length;
  }
  return n;
}

/**
 * Records an update of `changed` fields in the outbox (section 3, "Update").
 * `before` gives the expected values (what the phone saw before this edit).
 * The entry also covers the rest of a changed field's group (FIELD_GROUPS,
 * like the shared buildUpdate): an amount change sends and expects the items
 * too, so a change of them elsewhere is an edit_edit conflict whose "mine"
 * holds the whole pair, and "Keep mine" can save it again (Garp's F1).
 */
function recordUpdate(db: Q, entity: Entity, before: Values & { id: string }, changed: string[], now: string): void {
  // A create held by an open conflict (rejected) sends the whole row when it is tried again.
  if (heldCreate(db, before.id)) return;
  const expected = withGroupFields(entity, changed);
  const last = newest(db, before.id);
  if (last && last.attempts === 0 && last.op === 'create') return; // the create sends the row as it is at send time
  if (last && last.attempts === 0 && last.op === 'update') {
    // An entry queued before the groups existed may lack a partner: it is added here, with its expectation.
    const fields = withGroupFields(entity, [...new Set([...last.fields, ...expected])]);
    const expect: Values = { ...(last.expect ?? {}) };
    for (const f of fields) if (!Object.prototype.hasOwnProperty.call(expect, f)) expect[f] = before[f] ?? null;
    db.update(outbox).set({ fields, expect }).where(eq(outbox.seq, last.seq)).run();
    return;
  }
  addEntry(db, { entity, row_id: before.id, op: 'update', fields: expected, expect: pick(before, expected) }, now);
}

/**
 * The fields to save when `changed` touches a group (FIELD_GROUPS): the other
 * fields of the group as the form shows them, where they differ from the row
 * now. So the amount and the items saved and sent are always the form's pair,
 * even after a pull changed one of them meanwhile (the server then answers
 * edit_edit), and the phone never refuses a save the user cannot explain.
 */
function withGroupPartners(entity: Entity, changed: string[], patch: Values, current: Values): void {
  for (const group of FIELD_GROUPS[entity] ?? []) {
    if (!group.some((f) => changed.includes(f))) continue;
    for (const f of group) {
      if (!changed.includes(f) && Object.prototype.hasOwnProperty.call(patch, f) && !sameValue(f, current[f], patch[f])) changed.push(f);
    }
  }
}

/** Adds a row (section 3, "Create"). `values` are the data fields; id, user and times are filled in. */
export function createLocal(db: Q, entity: Entity, userId: string, values: Values, now: string): LocalRow {
  const id = typeof values.id === 'string' ? values.id : newId();
  const row = checked(entity, {
    ...CREATE_DEFAULTS[entity],
    ...values,
    id,
    user_id: userId,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  });
  return db.transaction((tx) => {
    refuseHeldParent(tx, entity, row);
    insertRow(tx, entity, { ...row, sync_status: 'pending', synced_seq: null });
    addEntry(tx, { entity, row_id: id, op: 'create', fields: [...DATA_FIELDS[entity]], expect: null }, now);
    return getRow(tx, entity, id)!;
  });
}

/**
 * Changes fields of a live row (section 3, "Update"). Returns false when nothing really changed.
 *
 * `base`: the row as the form showed it when it opened (every edit sheet passes it,
 * like the web's buildUpdate). Only the fields the user changed against it go out,
 * expecting its values. A sync while the form was open may have pulled another
 * device's change: a field the user did not touch keeps that change (it is not
 * written back), and a field both changed comes back from the server as a sync
 * issue (edit_edit). Without `base`, the row as it is now is the base.
 */
export function updateLocal(db: Q, entity: Entity, id: string, patch: Values, now: string, base?: Values): boolean {
  return db.transaction((tx) => {
    const current = getRow(tx, entity, id);
    if (!current) throw new SaveError('This record is not on this phone.');
    if (current.deleted_at) throw new SaveError('This record was deleted.');
    const from = base ?? current;
    const changed = Object.keys(patch).filter(
      (f) =>
        DATA_FIELDS[entity].includes(f) &&
        f !== 'deleted_at' &&
        !sameValue(f, from[f], patch[f]) &&
        !sameValue(f, current[f], patch[f]), // already this value here (pulled meanwhile): nothing to send
    );
    if (changed.length === 0) return false;
    const linked = base ? (LINKED[entity] ?? []) : [];
    if (changed.some((f) => linked.includes(f))) {
      for (const f of linked) {
        if (!changed.includes(f) && Object.prototype.hasOwnProperty.call(patch, f) && !sameValue(f, current[f], patch[f])) changed.push(f);
      }
    }
    withGroupPartners(entity, changed, patch, current);
    const row = checked(entity, { ...current, ...pick(patch, changed), updated_at: now });
    refuseHeldParent(tx, entity, row, changed);
    updateRow(tx, entity, id, { ...pick(row, changed), updated_at: now });
    // Expected: what the form showed for these fields, not what a later pull left in the row.
    recordUpdate(tx, entity, { ...current, ...pick(from, changed), id }, changed, now);
    refreshStatus(tx, entity, id);
    return true;
  });
}

/**
 * Deletes a row (section 3, "Delete"). A row that never left the phone is
 * removed for good. A row with live children is refused, like on the server.
 */
export function deleteLocal(db: Q, entity: Entity, id: string, now: string): boolean {
  return db.transaction((tx) => {
    const before = getRow(tx, entity, id);
    if (!before || before.deleted_at) return false;
    const children = liveChildren(tx, entity, id);
    if (children > 0) {
      throw new SaveError(`Not deleted: it still has ${children} ${children === 1 ? 'entry' : 'entries'}. Delete or move them first, or archive it.`);
    }
    const entries = entriesOf(tx, id);
    const only = entries.length === 1 ? entries[0]! : undefined;
    if (only && only.op === 'create' && only.attempts === 0) {
      tx.delete(outbox).where(eq(outbox.seq, only.seq)).run();
      deleteRowForGood(tx, entity, id);
      return true;
    }
    const held = heldCreate(tx, id);
    if (held) {
      // Never reached the server (its create was refused): drop it here too.
      const left = held.entries.filter((e) => e.row_id !== id);
      tx.update(sync_conflicts)
        .set(left.length ? { entries: left } : { entries: left, resolved_at: now, resolution: 'discarded' })
        .where(eq(sync_conflicts.id, held.id))
        .run();
      for (const e of entries) tx.delete(outbox).where(eq(outbox.seq, e.seq)).run();
      deleteRowForGood(tx, entity, id);
      return true;
    }
    const expect: Values = {};
    for (const f of mFields(entity)) expect[f] = f === 'deleted_at' ? null : (before[f] ?? null);
    addEntry(tx, { entity, row_id: id, op: 'delete', fields: ['deleted_at'], expect }, now);
    // updated_at stays: the delete sends deleted_at as its time, and an undo before
    // sending leaves the row exactly as it was.
    updateRow(tx, entity, id, { deleted_at: now });
    refreshStatus(tx, entity, id);
    return true;
  });
}

/**
 * Brings a deleted row back (section 3, "Restore"), optionally with changes
 * ("Restore with my changes"). An unsent delete is simply taken out.
 */
export function restoreLocal(db: Q, entity: Entity, id: string, now: string, patch: Values = {}): boolean {
  return db.transaction((tx) => {
    const before = getRow(tx, entity, id);
    if (!before || !before.deleted_at) return false;
    const changed = Object.keys(patch).filter(
      (f) => DATA_FIELDS[entity].includes(f) && f !== 'deleted_at' && !sameValue(f, before[f], patch[f]),
    );
    const row = checked(entity, { ...before, ...pick(patch, changed), deleted_at: null, updated_at: now });
    refuseHeldParent(tx, entity, row, changed);
    const unsentDelete = [...entriesOf(tx, id)].reverse().find((e) => e.op === 'delete' && e.attempts === 0);
    if (unsentDelete) {
      // The delete never left the phone: take it out; the row is as before it.
      tx.delete(outbox).where(eq(outbox.seq, unsentDelete.seq)).run();
      updateRow(tx, entity, id, changed.length ? { ...pick(row, changed), deleted_at: null, updated_at: now } : { deleted_at: null });
      if (changed.length) recordUpdate(tx, entity, before, changed, now);
    } else {
      updateRow(tx, entity, id, { ...pick(row, changed), deleted_at: null, updated_at: now });
      recordUpdate(tx, entity, before, ['deleted_at', ...changed], now);
    }
    refreshStatus(tx, entity, id);
    return true;
  });
}
