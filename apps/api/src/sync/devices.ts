import { OLDEST_SAFE_SCHEMA_VERSION, SCHEMA_VERSION, type Platform } from '@nami/shared';
import { eq, sql } from 'drizzle-orm';
import type { Queryable } from '../db/client';
import { devices, server_meta } from '../db/schema';
import { ApiError } from '../errors';

/** Registers the device for this user on first contact; 403 if the ID belongs to someone else. */
export async function registerDevice(q: Queryable, userId: string, deviceId: string, platform: Platform): Promise<void> {
  const [existing] = await q
    .select({ user_id: devices.user_id })
    .from(devices)
    .where(eq(devices.id, deviceId))
    .for('update');
  if (existing && existing.user_id !== userId) {
    throw new ApiError(403, 'forbidden_device', 'This device ID belongs to another user. Make a new device ID.');
  }
  if (!existing) {
    await q.insert(devices).values({ id: deviceId, user_id: userId, platform }).onConflictDoNothing();
  }
}

export async function notePush(q: Queryable, deviceId: string): Promise<void> {
  await q.update(devices).set({ last_push_at: sql`now()` }).where(eq(devices.id, deviceId));
}

export async function notePull(q: Queryable, deviceId: string, cursor: number): Promise<void> {
  await q
    .update(devices)
    .set({ last_pull_at: sql`now()`, last_pull_cursor: cursor })
    .where(eq(devices.id, deviceId));
}

export async function readDatasetId(q: Queryable): Promise<string> {
  const [row] = await q.select({ value: server_meta.value }).from(server_meta).where(eq(server_meta.key, 'dataset_id'));
  if (!row) throw new Error('server_meta has no dataset_id (migrations not applied?)');
  return row.value;
}

/** Whole-request checks shared by push and pull (03-sync.md, section 6, step 2). */
export function checkVersionAndDataset(
  schemaVersion: number,
  datasetId: string | null | undefined,
  opts: { minSchemaVersion: number; datasetId: string },
): void {
  // Stage 5: the floor holds whatever the settings say (an app below 3 drops
  // costs; below 4, since 2026-12-28, titles and items).
  if (schemaVersion < Math.max(opts.minSchemaVersion, OLDEST_SAFE_SCHEMA_VERSION)) {
    throw new ApiError(426, 'upgrade_required', 'This app version is too old for the server. Please update the app.');
  }
  if (schemaVersion > SCHEMA_VERSION) {
    // garp-stage1 N7: say so clearly instead of rejecting each change for unknown fields.
    throw new ApiError(409, 'server_too_old', 'This app is newer than the server. Please update the server.');
  }
  if (datasetId !== null && datasetId !== undefined && datasetId !== opts.datasetId) {
    throw new ApiError(409, 'dataset_changed', 'The server database was reset or replaced.');
  }
}
