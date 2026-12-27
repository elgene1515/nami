// A test SQLite for the phone code: Drizzle's own expo-sqlite driver on top of
// Node's built-in SQLite (node:sqlite, in memory). It offers the few calls the
// driver uses (prepareSync, executeSync, executeForRawResultSync), so the
// phone's repo and sync code runs here exactly as on the phone, with no
// install scripts and no native module.
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/expo-sqlite/driver';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import type { SQLiteDatabase } from 'expo-sqlite';
import bundle from '../src/db/migrations';
import * as schema from '../src/db/schema';
import type { Db } from '../src/db/types';

class NodeStatement {
  constructor(private readonly s: StatementSync) {}

  executeSync(params: unknown[] = []) {
    const p = params as SQLInputValue[];
    if (this.s.columns().length === 0) {
      const r = this.s.run(...p);
      return { changes: Number(r.changes), lastInsertRowId: Number(r.lastInsertRowid), getAllSync: () => [], getFirstSync: () => null };
    }
    const rows = this.s.all(...p).map((r) => ({ ...r }));
    return { changes: 0, lastInsertRowId: 0, getAllSync: () => rows, getFirstSync: () => rows[0] ?? null };
  }

  executeForRawResultSync(params: unknown[] = []) {
    this.s.setReturnArrays(true);
    try {
      const rows = this.s.all(...(params as SQLInputValue[]));
      return { getAllSync: () => rows };
    } finally {
      this.s.setReturnArrays(false);
    }
  }
}

class NodeSQLite {
  constructor(readonly raw: DatabaseSync) {}
  prepareSync(source: string) {
    return new NodeStatement(this.raw.prepare(source));
  }
}

/**
 * A fresh in-memory phone database with the bundled migrations applied (or
 * only some of them, to test a later migration on existing rows).
 */
export async function openTestDb(migrations: Parameters<typeof migrate>[1] = bundle): Promise<Db> {
  const raw = new DatabaseSync(':memory:');
  const db = drizzle(new NodeSQLite(raw) as unknown as SQLiteDatabase, { schema });
  await migrate(db, migrations);
  return db;
}
