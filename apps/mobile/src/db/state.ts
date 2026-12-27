// The phone's small key/value table (02-schema.md, section 5.1).
import { newId } from '@nami/shared';
import { eq } from 'drizzle-orm';
import { sync_state } from './schema';
import type { Q } from './types';

export type StateKey =
  | 'device_id'
  | 'user_id'
  | 'dataset_id'
  | 'pull_cursor'
  | 'last_sync_ok_at'
  | 'server_clock_offset_ms'
  /** Set when sync must wait for the user (dataset_changed, resync_required). */
  | 'blocked';

export function getState(db: Q, key: StateKey): string | null {
  return db.select().from(sync_state).where(eq(sync_state.key, key)).get()?.value ?? null;
}

export function setState(db: Q, key: StateKey, value: string): void {
  db.insert(sync_state).values({ key, value }).onConflictDoUpdate({ target: sync_state.key, set: { value } }).run();
}

export function clearState(db: Q, key: StateKey): void {
  db.delete(sync_state).where(eq(sync_state.key, key)).run();
}

/** This install's device ID (made once; a new one after a "device belongs to another user" answer). */
export function deviceId(db: Q): string {
  const id = getState(db, 'device_id');
  if (id) return id;
  const made = newId();
  setState(db, 'device_id', made);
  return made;
}

export function pullCursor(db: Q): number {
  return Number(getState(db, 'pull_cursor') ?? '0') || 0;
}
