// Copying a server row into the phone's table (03-sync.md, sections 4 and 7).
import { isStaleIncoming, mergeIncoming, type Entity, type ServerRow } from '@nami/shared';
import { getRow, insertRow, updateRow, wireOf } from '../db/rows';
import type { Q } from '../db/types';
import { refreshStatus } from '../repo/status';

/**
 * Writes the server's value of every field except the ones in `keep` (fields
 * this phone still has pending), and sets synced_seq. Returns false when skipped.
 * - 'pull': a revision the phone already has (synced_seq >= server_seq) is skipped (section 7).
 * - 'answer' (a push answer): only an older revision is skipped. The same
 *   revision is copied again, because after a conflict or a refusal the local
 *   row still holds the change the server did not take.
 */
export function copyServerRow(db: Q, entity: Entity, row: ServerRow, keep: ReadonlySet<string>, from: 'pull' | 'answer'): boolean {
  const local = getRow(db, entity, row.id);
  if (local && from === 'pull' && isStaleIncoming(local.synced_seq, row.server_seq)) return false;
  if (local && from === 'answer' && local.synced_seq !== null && local.synced_seq > row.server_seq) return false;
  const incoming = wireOf(entity, row);
  if (!local) {
    insertRow(db, entity, { ...incoming, sync_status: 'synced', synced_seq: row.server_seq });
  } else {
    const merged = mergeIncoming(wireOf(entity, local), incoming, keep);
    updateRow(db, entity, row.id, { ...merged, synced_seq: row.server_seq });
  }
  refreshStatus(db, entity, row.id);
  return true;
}
