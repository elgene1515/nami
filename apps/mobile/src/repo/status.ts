// Outbox entries, open conflicts and the sync_status they give a row.
import { DATA_FIELDS, withGroupFields, type Entity } from '@nami/shared';
import { asc, eq, isNull } from 'drizzle-orm';
import { updateRow } from '../db/rows';
import { outbox, sync_conflicts } from '../db/schema';
import type { Q } from '../db/types';

export type OutboxEntry = typeof outbox.$inferSelect;
export type ConflictRecord = typeof sync_conflicts.$inferSelect;

/** The outbox entries of one row, oldest first. */
export function entriesOf(db: Q, rowId: string): OutboxEntry[] {
  return db.select().from(outbox).where(eq(outbox.row_id, rowId)).orderBy(asc(outbox.seq)).all();
}

/**
 * The fields of a row this phone still has to send (a create counts as every
 * field). While anything is pending, updated_at is kept too: it is the time of
 * the newest local edit, which the server gets with that edit. A pending field
 * keeps the rest of its group too (FIELD_GROUPS: a transaction's amount and
 * items), also for an entry an older app version queued with the amount only,
 * so a pull never puts the server's items next to this phone's amount.
 */
export function pendingFields(db: Q, entity: Entity, rowId: string): Set<string> {
  const out = new Set<string>();
  for (const e of entriesOf(db, rowId)) {
    for (const f of withGroupFields(entity, e.op === 'create' ? DATA_FIELDS[entity] : e.fields)) out.add(f);
    out.add('updated_at');
  }
  return out;
}

export function openConflicts(db: Q): ConflictRecord[] {
  return db.select().from(sync_conflicts).where(isNull(sync_conflicts.resolved_at)).orderBy(asc(sync_conflicts.detected_at)).all();
}

/** Every row an open conflict is about: its own row and the rows whose entries it holds. */
export function rowsInConflict(db: Q): Set<string> {
  const out = new Set<string>();
  for (const c of openConflicts(db)) {
    out.add(c.row_id);
    for (const e of c.entries) out.add(e.row_id);
  }
  return out;
}

/** The open conflict that holds this row's create (a rejected create, or a child of one), if any. */
export function heldCreate(db: Q, rowId: string): ConflictRecord | undefined {
  return openConflicts(db).find((c) => c.entries.some((e) => e.row_id === rowId && e.op === 'create'));
}

/** 03-sync.md, section 3, step 4: conflict if an open conflict is about the row, else pending if it has entries. */
export function refreshStatus(db: Q, entity: Entity, id: string): void {
  const status = rowsInConflict(db).has(id) ? 'conflict' : entriesOf(db, id).length > 0 ? 'pending' : 'synced';
  updateRow(db, entity, id, { sync_status: status });
}

export function outboxCount(db: Q): number {
  return db.select({ seq: outbox.seq }).from(outbox).all().length;
}
