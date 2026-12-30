import pg from 'pg';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
// Opens the server database. v1 uses PGlite only (PostgreSQL inside Node):
// a folder on disk when the user starts the API, or memory only in tests.
// (The postgres-js driver for hosted PostgreSQL comes with the Supabase move.)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from './schema';

// pg returns bigint (int8) as a string; PGlite returns a number. Make them match.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => {
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : BigInt(value);
});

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

/** Online: Wasmer's managed PostgreSQL. TLS stays on; its CA is private, so the chain is not checked. */
export async function openPostgres(env: NodeJS.ProcessEnv): Promise<Database> {
  const pool = new pg.Pool({
    host: env.DB_HOST,
    port: Number(env.DB_PORT),
    database: env.DB_NAME,
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    ssl: { rejectUnauthorized: false },
    options: '-c timezone=UTC',
  });
  pool.on('error', (err) => console.error('Database connection error:', err.message));
  const db = drizzlePg(pool, { schema });
  await migratePg(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db: db as unknown as Db, close: () => pool.end() };
}