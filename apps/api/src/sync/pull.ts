// GET /sync/pull, server side (03-sync.md, section 7).
import {
  ENTITIES,
  PullQuerySchema,
  isEntity,
  nowIso,
  type PullChange,
  type PullResponse,
} from '@nami/shared';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { toWireRow } from '../db/rows';
import { user_sync_counters } from '../db/schema';
import { ApiError, badRequest } from '../errors';
import { checkVersionAndDataset, notePull, registerDevice } from './devices';

export interface PullOptions {
  datasetId: string;
  minSchemaVersion: number;
}

/**
 * One statement over all seven tables, so every part comes from the same
 * snapshot. Each part reads at most `limit` rows through the
 * (user_id, server_seq) index.
 */
function pullQuery(userId: string, cursor: number, limit: number): SQL {
  const parts = ENTITIES.map(
    (e) => sql`(SELECT ${e}::text AS entity, t.server_seq, to_jsonb(t) AS row_data
       FROM ${sql.identifier(e)} AS t
      WHERE t.user_id = ${userId} AND t.server_seq > ${cursor}
      ORDER BY t.server_seq
      LIMIT ${limit})`,
  );
  return sql`SELECT entity, server_seq, row_data FROM (${sql.join(parts, sql` UNION ALL `)}) AS changes
    ORDER BY server_seq
    LIMIT ${limit}`;
}

export async function handlePull(db: Db, userId: string, query: Record<string, string>, opts: PullOptions): Promise<PullResponse> {
  const parsed = PullQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw badRequest(
      'Bad pull request',
      parsed.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`),
    );
  }
  const q = parsed.data;
  checkVersionAndDataset(q.schema_version, q.dataset_id, opts);
  await registerDevice(db, userId, q.device_id, q.platform);

  const [counter] = await db
    .select({ last_seq: user_sync_counters.last_seq })
    .from(user_sync_counters)
    .where(eq(user_sync_counters.user_id, userId));
  if (q.cursor > (counter?.last_seq ?? 0)) {
    throw new ApiError(409, 'resync_required', 'The cursor is ahead of the server. Download everything again.');
  }

  const result = await db.execute(pullQuery(userId, q.cursor, q.limit));
  const rows = result.rows as Array<{ entity: string; server_seq: unknown; row_data: Record<string, unknown> }>;
  const changes: PullChange[] = rows.map((r) => {
    if (!isEntity(r.entity)) throw new Error(`Unknown entity in pull: ${r.entity}`);
    return { entity: r.entity, row: toWireRow(r.entity, r.row_data) };
  });
  const cursor = changes.length ? changes[changes.length - 1]!.row.server_seq : q.cursor;
  await notePull(db, q.device_id, cursor);

  return {
    changes,
    cursor,
    has_more: changes.length === q.limit,
    server_time: nowIso(),
    dataset_id: opts.datasetId,
  };
}
