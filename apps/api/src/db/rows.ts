// Reading and writing synced rows with plain SQL. Table and column names
// come only from the fixed lists in @nami/shared (never from a request), and
// every value is a bound parameter.
import { ENTITIES, ROW_FIELDS, isJsonField, normalizeTimestamp, type Entity, type ServerRow } from '@nami/shared';
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { Queryable } from './client';

const TIMESTAMP_FIELDS = new Set(['created_at', 'updated_at', 'deleted_at', 'archived_at']);

const table = (entity: Entity): SQLWrapper => {
  if (!ENTITIES.includes(entity)) throw new Error(`Unknown table ${String(entity)}`);
  return sql.identifier(entity);
};

const column = (entity: Entity, field: string): SQLWrapper => {
  if (!ROW_FIELDS[entity].includes(field)) throw new Error(`Unknown column ${entity}.${field}`);
  return sql.identifier(field);
};

/**
 * One value as a bound parameter. A list (JSON_FIELDS, SCHEMA_VERSION 4: a
 * transaction's items) goes in as JSON text cast to jsonb: a JS array in a sql
 * template would otherwise become a list of parameters. null stays NULL.
 */
const param = (entity: Entity, field: string, value: unknown): SQL => {
  const v = value ?? null;
  return v !== null && isJsonField(entity, field) ? sql`${JSON.stringify(v)}::jsonb` : sql`${v}`;
};

/** Turns a row as PostgreSQL's to_jsonb gives it into the wire form (ISO timestamps, server_seq kept). */
export function toWireRow(entity: Entity, data: Record<string, unknown>): ServerRow {
  const out: Record<string, unknown> = {};
  for (const f of ROW_FIELDS[entity]) {
    const v = data[f] ?? null;
    out[f] = TIMESTAMP_FIELDS.has(f) ? normalizeTimestamp(v as string | null) : v;
  }
  out.server_seq = Number(data.server_seq);
  return out as ServerRow;
}

export interface StoredRow {
  /** owner of the row (compare before showing it to anyone) */
  user_id: string;
  row: ServerRow;
}

async function rows(q: Queryable, query: SQL): Promise<Array<Record<string, unknown>>> {
  const result = await q.execute(query);
  return result.rows as Array<Record<string, unknown>>;
}

/** Loads one row by ID, whoever owns it. `lock` takes a row lock until the transaction ends. */
export async function loadRow(q: Queryable, entity: Entity, id: string, lock = false): Promise<StoredRow | null> {
  const found = await rows(
    q,
    sql`SELECT to_jsonb(t) AS row_data FROM ${table(entity)} AS t WHERE t.id = ${id}${lock ? sql` FOR UPDATE` : sql``}`,
  );
  if (found.length === 0) return null;
  const data = found[0]!.row_data as Record<string, unknown>;
  return { user_id: String(data.user_id), row: toWireRow(entity, data) };
}

/**
 * Loads a row for a write by this user. Only this user's row is locked (until
 * the transaction ends); another user's row is read without a lock, so the
 * caller can answer "forbidden" without ever holding someone else's row.
 */
export async function loadRowForWrite(q: Queryable, entity: Entity, id: string, userId: string): Promise<StoredRow | null> {
  const own = await rows(
    q,
    sql`SELECT to_jsonb(t) AS row_data FROM ${table(entity)} AS t WHERE t.id = ${id} AND t.user_id = ${userId} FOR UPDATE`,
  );
  if (own.length) return { user_id: userId, row: toWireRow(entity, own[0]!.row_data as Record<string, unknown>) };
  return loadRow(q, entity, id);
}

/** Loads a row only if it belongs to this user. */
export async function loadOwnRow(q: Queryable, entity: Entity, id: string, userId: string): Promise<ServerRow | null> {
  const stored = await loadRow(q, entity, id);
  return stored && stored.user_id === userId ? stored.row : null;
}

/** Inserts a full row. The trigger sets server_seq and server_updated_at. */
export async function insertRow(
  q: Queryable,
  entity: Entity,
  values: Record<string, unknown>,
  deviceId: string | null,
): Promise<ServerRow> {
  const fields = ROW_FIELDS[entity].filter((f) => Object.prototype.hasOwnProperty.call(values, f));
  const cols = sql.join([...fields.map((f) => column(entity, f)), sql.identifier('last_device_id')], sql`, `);
  const vals = sql.join([...fields.map((f) => param(entity, f, values[f])), sql`${deviceId}`], sql`, `);
  const out = await rows(q, sql`INSERT INTO ${table(entity)} AS t (${cols}) VALUES (${vals}) RETURNING to_jsonb(t) AS row_data`);
  return toWireRow(entity, out[0]!.row_data as Record<string, unknown>);
}

/** Updates the given fields of one row. The trigger sets server_seq and server_updated_at. */
export async function updateRow(
  q: Queryable,
  entity: Entity,
  id: string,
  values: Record<string, unknown>,
  deviceId: string | null,
): Promise<ServerRow> {
  const fields = Object.keys(values);
  if (fields.length === 0) throw new Error('updateRow: nothing to update');
  const sets = sql.join(
    [
      ...fields.map((f) => sql`${column(entity, f)} = ${param(entity, f, values[f])}`),
      sql`${sql.identifier('last_device_id')} = ${deviceId}`,
    ],
    sql`, `,
  );
  const out = await rows(q, sql`UPDATE ${table(entity)} AS t SET ${sets} WHERE t.id = ${id} RETURNING to_jsonb(t) AS row_data`);
  if (out.length === 0) throw new Error(`updateRow: ${entity} ${id} not found`);
  return toWireRow(entity, out[0]!.row_data as Record<string, unknown>);
}
