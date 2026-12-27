// Generic access to the seven synced tables by entity name. Only columns of
// the sync contract (plus sync_status and synced_seq) are ever written, so a
// field the server adds later cannot reach SQLite by mistake.
import { ENTITIES, ROW_FIELDS, isEntity, type Entity } from '@nami/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { LocalRow, Q } from './types';

const PHONE_COLUMNS = ['sync_status', 'synced_seq'] as const;
const COLUMNS: Record<Entity, ReadonlySet<string>> = Object.fromEntries(
  ENTITIES.map((e) => [e, new Set([...ROW_FIELDS[e], ...PHONE_COLUMNS])]),
) as unknown as Record<Entity, ReadonlySet<string>>;

function table(entity: Entity): ReturnType<typeof sql.identifier> {
  if (!isEntity(entity)) throw new Error(`Unknown table ${String(entity)}`);
  return sql.identifier(entity);
}

function writable(entity: Entity, values: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(values).filter(([k, v]) => COLUMNS[entity].has(k) && v !== undefined);
}

export function getRow(db: Q, entity: Entity, id: string): LocalRow | undefined {
  return db.get<LocalRow | undefined>(sql`SELECT * FROM ${table(entity)} WHERE id = ${id}`) ?? undefined;
}

export function listRows(db: Q, entity: Entity, where?: SQL, orderBy?: SQL): LocalRow[] {
  return db.all<LocalRow>(
    sql`SELECT * FROM ${table(entity)}${where ? sql` WHERE ${where}` : sql``}${orderBy ? sql` ORDER BY ${orderBy}` : sql``}`,
  );
}

export function insertRow(db: Q, entity: Entity, row: Record<string, unknown>): void {
  const cols = writable(entity, row);
  db.run(
    sql`INSERT INTO ${table(entity)} (${sql.join(
      cols.map(([k]) => sql.identifier(k)),
      sql`, `,
    )}) VALUES (${sql.join(
      cols.map(([, v]) => sql`${v}`),
      sql`, `,
    )})`,
  );
}

export function updateRow(db: Q, entity: Entity, id: string, patch: Record<string, unknown>): void {
  const cols = writable(entity, patch).filter(([k]) => k !== 'id');
  if (cols.length === 0) return;
  db.run(
    sql`UPDATE ${table(entity)} SET ${sql.join(
      cols.map(([k, v]) => sql`${sql.identifier(k)} = ${v}`),
      sql`, `,
    )} WHERE id = ${id}`,
  );
}

/** Removes a row for good: only for a row that never left the phone. */
export function deleteRowForGood(db: Q, entity: Entity, id: string): void {
  db.run(sql`DELETE FROM ${table(entity)} WHERE id = ${id}`);
}

/** The wire fields of a stored row (what the server knows), without the phone's columns. */
export function wireOf(entity: Entity, row: Record<string, unknown>): Record<string, unknown> & { id: string } {
  const out: Record<string, unknown> = {};
  for (const f of ROW_FIELDS[entity]) if (f in row) out[f] = row[f] ?? null;
  return out as Record<string, unknown> & { id: string };
}
