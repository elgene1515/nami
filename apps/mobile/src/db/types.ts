// The database handle every non-UI module takes. In the app it is Drizzle's
// expo-sqlite driver on expo-sqlite; in the Node tests it is the same driver on
// Node's built-in SQLite (test/sqlite-node.ts). Nothing here imports React Native.
import type { Entity } from '@nami/shared';
import type { ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite/driver';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type { SQLiteRunResult } from 'expo-sqlite';
import type * as schema from './schema';

export type Db = ExpoSQLiteDatabase<typeof schema>;

/** The database or an open transaction (every repo/sync function works inside either). */
export type Q = BaseSQLiteDatabase<'sync', SQLiteRunResult, typeof schema>;

/** A synced row as stored on the phone: the wire fields plus sync_status and synced_seq. */
export type LocalRow = Record<string, unknown> & {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  sync_status: 'pending' | 'synced' | 'conflict';
  synced_seq: number | null;
};

export type { Entity };
