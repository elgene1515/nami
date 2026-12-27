// Opens this user's own database on the phone (one file per user, so another
// sign-in never mixes data; assumption A11) and brings its tables up to date
// with the bundled migrations (works in Expo Go: no .sql file loading).
import { drizzle } from 'drizzle-orm/expo-sqlite';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { openDatabaseSync } from 'expo-sqlite';
import bundle from './migrations';
import * as schema from './schema';
import type { Db } from './types';

export async function openUserDb(userId: string): Promise<Db> {
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error('Unexpected user ID');
  const client = openDatabaseSync(`nami-${userId}.db`);
  client.execSync('PRAGMA journal_mode = WAL;');
  const db = drizzle(client, { schema });
  await migrate(db, bundle);
  return db;
}
