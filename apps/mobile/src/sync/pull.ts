// Pull, phone side (03-sync.md, section 7): one page in one SQLite transaction,
// together with its cursor, so a crash in the middle loses nothing.
import { isEntity, type PullResponse } from '@nami/shared';
import { getRow } from '../db/rows';
import { getState, setState } from '../db/state';
import type { Q } from '../db/types';
import { pendingFields } from '../repo/status';
import { copyServerRow } from './copy';

export function applyPullPage(db: Q, page: PullResponse): number {
  return db.transaction((tx) => {
    let written = 0;
    for (const change of page.changes) {
      if (!isEntity(change.entity)) continue; // a table this app version does not know
      const local = getRow(tx, change.entity, change.row.id);
      // Fields this phone still has pending keep their local values; the push settles them.
      const keep = local ? pendingFields(tx, change.entity, change.row.id) : new Set<string>();
      if (copyServerRow(tx, change.entity, change.row, keep, 'pull')) written++;
    }
    setState(tx, 'pull_cursor', String(page.cursor));
    if (!getState(tx, 'dataset_id')) setState(tx, 'dataset_id', page.dataset_id);
    return written;
  });
}
