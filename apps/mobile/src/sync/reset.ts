// The two choices after the server database was reset or replaced
// (409 dataset_changed, 03-sync.md, section 13), and "download fresh" after
// 409 resync_required.
import { DATA_FIELDS, ENTITIES, defaultCategoryRows, mFields, newId, sameValue, type Entity } from '@nami/shared';
import { asc, isNull, sql } from 'drizzle-orm';
import { listRows, updateRow } from '../db/rows';
import { outbox, sync_conflicts } from '../db/schema';
import { clearState, getState } from '../db/state';
import type { Q } from '../db/types';
import { seedDefaultCategories } from '../repo/actions';

/** Parents before children, so every create finds its parent on the server. Every entity, once (spending_limits: stage 5, points at categories only; garp-stage5 S1). */
export const UPLOAD_ORDER: readonly Entity[] = ['wallets', 'categories', 'stashes', 'loans', 'transactions', 'stash_movements', 'loan_entries', 'spending_limits'];

/** What a "download fresh" would throw away: the changes not on the server yet. */
export function unsyncedChanges(db: Q): Array<{ entity: string; op: string; count: number }> {
  const counts = new Map<string, { entity: string; op: string; count: number }>();
  for (const e of db.select().from(outbox).orderBy(asc(outbox.seq)).all()) {
    const key = `${e.entity}:${e.op}`;
    const c = counts.get(key) ?? { entity: e.entity, op: e.op, count: 0 };
    c.count++;
    counts.set(key, c);
  }
  const issues = db.select({ id: sync_conflicts.id }).from(sync_conflicts).where(isNull(sync_conflicts.resolved_at)).all().length;
  if (issues > 0) counts.set('issues', { entity: 'sync issues', op: 'open', count: issues });
  return [...counts.values()];
}

/**
 * "Download fresh": local data wiped and pulled again from 0. The device ID
 * and the user stay; the default categories are put back (the server has them).
 */
export function downloadFresh(db: Q, userId: string | null, now: string): void {
  db.transaction((tx) => {
    for (const e of ENTITIES) tx.run(sql`DELETE FROM ${sql.identifier(e)}`);
    tx.delete(outbox).run();
    tx.delete(sync_conflicts).run();
    for (const k of ['pull_cursor', 'dataset_id', 'blocked', 'last_sync_ok_at'] as const) clearState(tx, k);
    if (userId) seedDefaultCategories(tx, userId, now);
  });
}

/**
 * "Upload this phone's data": every local row is queued as a create, meant for
 * a fresh, empty server. Open conflicts are dropped (they were about the old
 * server). The next push adopts the new server's dataset_id.
 *
 * The new server already has the user's default categories (made at sign-in,
 * same IDs), so their creates come back "unchanged". A default category this
 * phone renamed, archived or deleted also gets an update (or delete) that
 * expects the default values, so the server takes this phone's version (and if
 * the server did not have it, the create already carried it).
 */
export function uploadEverything(db: Q, now: string): number {
  return db.transaction((tx) => {
    tx.delete(outbox).run();
    tx.delete(sync_conflicts).run();
    const userId = getState(tx, 'user_id');
    const defaults = new Map(userId ? defaultCategoryRows(userId, now).map((r) => [r.id, r as unknown as Record<string, unknown>]) : []);
    const queue = (entity: Entity, rowId: string, op: 'create' | 'update' | 'delete', fields: string[], expect: Record<string, unknown> | null) =>
      tx.insert(outbox).values({ mutation_id: newId(), entity, row_id: rowId, op, fields, expect, created_at: now }).run();
    let n = 0;
    for (const entity of UPLOAD_ORDER) {
      for (const row of listRows(tx, entity, undefined, sql`created_at, id`)) {
        updateRow(tx, entity, row.id, { sync_status: 'pending', synced_seq: null });
        queue(entity, row.id, 'create', [...DATA_FIELDS[entity]], null);
        n++;
        const seed = entity === 'categories' ? defaults.get(row.id) : undefined;
        if (!seed) continue;
        if (row.deleted_at) {
          const expect: Record<string, unknown> = {};
          for (const f of mFields(entity)) expect[f] = f === 'deleted_at' ? null : (seed[f] ?? null);
          queue(entity, row.id, 'delete', ['deleted_at'], expect);
          continue;
        }
        const changed = DATA_FIELDS[entity].filter((f) => f !== 'deleted_at' && !sameValue(f, row[f], seed[f]));
        if (changed.length === 0) continue;
        const expect: Record<string, unknown> = {};
        for (const f of changed) expect[f] = seed[f] ?? null;
        queue(entity, row.id, 'update', changed, expect);
      }
    }
    for (const k of ['pull_cursor', 'dataset_id', 'blocked'] as const) clearState(tx, k);
    return n;
  });
}
