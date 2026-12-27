// Opens the server database. v1 uses PGlite only (PostgreSQL inside Node):
// a folder on disk when the user starts the API, or memory only in tests.
// (The postgres-js driver for hosted PostgreSQL comes with the Supabase move.)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from './schema';

export type Db = PgliteDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Something that can run a query: the database or an open transaction. */
export type Queryable = Db | Tx;

export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

export interface Database {
  db: Db;
  close(): Promise<void>;
}

/**
 * @param dataDir a folder for the data, or null for memory only (tests)
 */
export async function openDatabase(dataDir: string | null): Promise<Database> {
  const client = dataDir === null ? new PGlite() : new PGlite(dataDir);
  await client.waitReady;
  // Timestamps as UTC text, whatever the PC's time zone.
  await client.exec(`SET TIME ZONE 'UTC'`);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, close: () => client.close() };
}
