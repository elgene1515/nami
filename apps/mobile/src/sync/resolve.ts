// The user's choice on a sync issue (03-sync.md, section 9, "What the user
// sees"). Same choices as the web. "Keep mine" queues a normal new change made
// from the row as the server has it now, so it applies unless the record
// changed yet again (then a fresh conflict shows). Nothing about conflicts is
// stored on the server.
import { DATA_FIELDS, isEntity, newId, withGroupFields, withWholeGroups, type Entity } from '@nami/shared';
import { eq } from 'drizzle-orm';
import { deleteRowForGood, getRow, updateRow } from '../db/rows';
import { outbox, sync_conflicts } from '../db/schema';
import type { Q } from '../db/types';
import { SaveError, deleteLocal, restoreLocal, updateLocal } from '../repo/outbox';
import { refreshStatus, type ConflictRecord } from '../repo/status';

export type IssueReason = ConflictRecord['reason'];

export const CHOICES: Record<IssueReason, { title: string; mine: string; theirs: string }> = {
  edit_edit: { title: 'Changed on another device since you edited it', mine: "Keep this phone's", theirs: 'Keep the other' },
  edit_deleted: { title: 'Deleted on another device after you edited it', mine: 'Restore with my changes', theirs: 'Leave it deleted' },
  delete_edited: { title: 'Changed on another device after you deleted it', mine: 'Delete anyway', theirs: 'Keep it' },
  has_children: { title: 'Not deleted: it still has entries', mine: 'Archive it instead', theirs: 'Keep it' },
  rejected: { title: 'The server refused this change', mine: 'Try again', theirs: 'Discard' },
};

export type Choice = 'mine' | 'theirs';

/** Why "Try again" refuses an older app's amount change on an entry that has items now. */
export const GOT_ITEMS_ELSEWHERE = 'This entry has items now. Discard this change and edit it again.';

/**
 * The data fields of "mine" (without deleted_at), for a new update. A group
 * (a transaction's amount and items) goes whole, also from an older app's
 * "mine" that has the amount only: the missing items are none
 * (withWholeGroups). That is right once the user has seen the other side
 * (edit_edit, edit_deleted). "Try again" on a refused change (`retry`) shows
 * no other side, and another device may have added items since (the issue
 * took the entry out of the outbox, so a pull brought them in): sending "no
 * items" would wipe them without a conflict, so that change is refused
 * instead and the issue stays open (Garp's re-check).
 */
function dataOf(entity: Entity, mine: Record<string, unknown>, row: Record<string, unknown>, retry: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of DATA_FIELDS[entity]) if (f !== 'deleted_at' && Object.prototype.hasOwnProperty.call(mine, f)) out[f] = mine[f];
  if (retry) {
    for (const f of withGroupFields(entity, Object.keys(out))) {
      if (!Object.prototype.hasOwnProperty.call(out, f) && row[f] !== null && row[f] !== undefined) throw new SaveError(GOT_ITEMS_ELSEWHERE);
    }
  }
  return withWholeGroups(entity, out);
}

/** Re-applies what this phone wanted to the row as it is now. `retry`: "Try again" on a refused change (see dataOf). */
function applyMine(db: Q, entity: Entity, id: string, mine: Record<string, unknown>, now: string, retry = false): void {
  const row = getRow(db, entity, id);
  if (!row) throw new SaveError('This record is not on this phone any more.');
  const wantsDeleted = typeof mine.deleted_at === 'string';
  if (wantsDeleted) {
    deleteLocal(db, entity, id, now);
  } else if (row.deleted_at) {
    restoreLocal(db, entity, id, now, dataOf(entity, mine, row, retry));
  } else {
    updateLocal(db, entity, id, dataOf(entity, mine, row, retry), now);
  }
}

/** "Try again" on a refused change: queue the held changes again (a create sends the row as it is now). */
function tryAgain(db: Q, c: ConflictRecord, entity: Entity, now: string): void {
  const mainCreated = c.entries.some((e) => e.row_id === c.row_id && e.op === 'create');
  for (const e of c.entries) {
    if (e.row_id === c.row_id && !mainCreated) continue; // re-applied from "mine" below
    if (!isEntity(e.entity) || !getRow(db, e.entity, e.row_id)) continue;
    db.insert(outbox)
      .values({ mutation_id: newId(), entity: e.entity, row_id: e.row_id, op: e.op, fields: e.fields, expect: e.expect, created_at: now })
      .run();
  }
  if (!mainCreated) applyMine(db, entity, c.row_id, c.mine, now, true);
}

/** "Discard" on a refused change: rows that never reached the server go; other held changes go back to what the phone saw before. */
function discard(db: Q, c: ConflictRecord): void {
  const created = new Set(c.entries.filter((e) => e.op === 'create').map((e) => e.row_id));
  for (const e of [...c.entries].reverse()) {
    if (!isEntity(e.entity)) continue;
    if (created.has(e.row_id)) {
      deleteRowForGood(db, e.entity, e.row_id);
    } else if (!(e.row_id === c.row_id && c.theirs) && e.expect) {
      // The main row already shows the server's version when the server has it.
      updateRow(db, e.entity, e.row_id, e.expect);
    }
  }
}

export function resolveConflict(db: Q, conflictId: string, choice: Choice, now: string): void {
  db.transaction((tx) => {
    const c = tx.select().from(sync_conflicts).where(eq(sync_conflicts.id, conflictId)).get();
    if (!c || c.resolved_at || !isEntity(c.entity)) return;
    const entity = c.entity;
    // Closed first, so the changes queued below are not held by it any more.
    const resolution = choice === 'mine' ? 'kept_mine' : c.reason === 'rejected' ? 'discarded' : 'kept_theirs';
    tx.update(sync_conflicts).set({ resolved_at: now, resolution }).where(eq(sync_conflicts.id, c.id)).run();
    if (choice === 'mine') {
      switch (c.reason) {
        case 'edit_edit':
        case 'edit_deleted':
          applyMine(tx, entity, c.row_id, c.mine, now);
          break;
        case 'delete_edited':
          deleteLocal(tx, entity, c.row_id, now);
          break;
        case 'has_children': {
          const row = getRow(tx, entity, c.row_id);
          if (row && !row.deleted_at && !row.archived_at) updateLocal(tx, entity, c.row_id, { archived_at: now }, now);
          break;
        }
        case 'rejected':
          tryAgain(tx, c, entity, now);
          break;
      }
    } else if (c.reason === 'rejected') {
      discard(tx, c);
    }
    const rows = new Map<string, Entity>([[c.row_id, entity]]);
    for (const e of c.entries) if (isEntity(e.entity)) rows.set(e.row_id, e.entity);
    for (const [id, ent] of rows) if (getRow(tx, ent, id)) refreshStatus(tx, ent, id);
  });
}
