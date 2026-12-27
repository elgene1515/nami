// Push, phone side (03-sync.md, section 4): build a batch, freeze it, and
// apply the server's answers. The network call itself is in engine.ts.
import {
  CHILDREN,
  DATA_FIELDS,
  MAX_BATCH,
  REFERENCES,
  buildCreate,
  isEntity,
  newId,
  type Entity,
  type MutationBody,
  type PushResult,
} from '@nami/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { getRow, listRows, wireOf } from '../db/rows';
import { outbox, sync_conflicts, type KeptEntry } from '../db/schema';
import type { Q } from '../db/types';
import { entriesOf, pendingFields, refreshStatus, type OutboxEntry } from '../repo/status';
import { ApiError } from './api';
import { copyServerRow } from './copy';

/** The rows an entry's change will point at: its link fields as they will be sent. */
function linksOf(db: Q, e: OutboxEntry): string[] {
  if (e.op === 'delete' || !isEntity(e.entity)) return [];
  const refs = REFERENCES[e.entity];
  if (refs.length === 0) return [];
  const sent = e.sent_body as MutationBody | null;
  const values = sent ? (sent.set as Record<string, unknown>) : getRow(db, e.entity, e.row_id);
  if (!values) return [];
  const out: string[] = [];
  for (const r of refs) {
    // An unsent update sends only its own fields; a create, or a frozen body, says it itself.
    if (!sent && e.op === 'update' && !e.fields.includes(r.field)) continue;
    const v = values[r.field];
    if (typeof v === 'string') out.push(v);
  }
  return out;
}

/**
 * Step 2: the oldest entry of each row, at most one per row, in seq order, up
 * to 100. Entries deferred earlier in this run are skipped (and so is the rest
 * of their row).
 * - A change that links to a new row whose create is queued later (an edit
 *   folded into an older entry, or an unsent create that now points at a newer
 *   wallet or category) takes that create into the batch first, so the server
 *   never sees the link before its parent (Garp's stage 3 review, S1).
 * - The batch ends at the first later entry of a row already in it, so nothing
 *   queued after that entry goes ahead of it (for example a loan's delete must
 *   not overtake the delete of an entry whose create is still unconfirmed, or
 *   the server answers has_children). The next batch goes on from there.
 */
export function buildBatch(db: Q, skip: ReadonlySet<string>): OutboxEntry[] {
  const all = db.select().from(outbox).orderBy(asc(outbox.seq)).all();
  const oldest = new Map<string, OutboxEntry>();
  for (const e of all) if (!oldest.has(e.row_id)) oldest.set(e.row_id, e);
  const seen = new Set<string>();
  const taken = new Set<string>();
  const out: OutboxEntry[] = [];

  /** `e`, after the queued creates of the new rows it links to (and theirs). */
  const withParents = (e: OutboxEntry, chain: OutboxEntry[], visiting: Set<string>): void => {
    visiting.add(e.row_id);
    for (const id of linksOf(db, e)) {
      const p = oldest.get(id);
      // No seq test (Garp RN1): any queued create not handled yet is newer than the entry that started the chain.
      if (!p || p.op !== 'create' || seen.has(id) || visiting.has(id) || skip.has(p.mutation_id)) continue;
      withParents(p, chain, visiting);
    }
    chain.push(e);
  };

  for (const e of all) {
    if (taken.has(e.row_id)) {
      if (oldest.get(e.row_id) === e) continue; // a create already taken ahead of a change that links to it
      break; // a later entry of a row already in the batch
    }
    if (seen.has(e.row_id)) continue; // the rest of a row deferred in this run
    seen.add(e.row_id);
    if (skip.has(e.mutation_id)) continue;
    const chain: OutboxEntry[] = [];
    withParents(e, chain, new Set());
    if (out.length + chain.length > MAX_BATCH) break;
    for (const c of chain) {
      seen.add(c.row_id);
      taken.add(c.row_id);
      out.push(c);
    }
    if (out.length >= MAX_BATCH) break;
  }
  return out;
}

function bodyOf(db: Q, e: OutboxEntry, now: string): MutationBody | null {
  if (!isEntity(e.entity)) return null;
  const row = getRow(db, e.entity, e.row_id);
  if (!row) return null;
  if (e.op === 'create') return buildCreate(e.entity, wireOf(e.entity, row), e.mutation_id);
  const base = { mutation_id: e.mutation_id, entity: e.entity, id: e.row_id, expect: e.expect ?? null };
  if (e.op === 'delete') {
    const at = row.deleted_at ?? now;
    return { ...base, op: 'delete', set: { deleted_at: at, updated_at: at } };
  }
  const set: Record<string, unknown> = { updated_at: row.updated_at };
  for (const f of e.fields) set[f] = row[f] ?? null;
  return { ...base, op: 'update', set };
}

/**
 * Step 3, the freeze rule: an entry's body is built once, stored in sent_body
 * and never changed again; attempts goes up for every entry. Committed before
 * the network call, so a crash during the call just repeats the same body.
 */
export function freezeBatch(db: Q, batch: OutboxEntry[], now: string): MutationBody[] {
  return db.transaction((tx) => {
    const bodies: MutationBody[] = [];
    for (const e of batch) {
      const body = (e.sent_body as MutationBody | null) ?? bodyOf(tx, e, now);
      if (!body) {
        // No row behind the entry (cannot happen through the repo): nothing to send.
        tx.delete(outbox).where(eq(outbox.seq, e.seq)).run();
        continue;
      }
      tx.update(outbox)
        .set({ sent_body: body as unknown as Record<string, unknown>, attempts: e.attempts + 1 })
        .where(eq(outbox.seq, e.seq))
        .run();
      bodies.push(body);
    }
    return bodies;
  });
}

const META = new Set(['created_at', 'updated_at']);

/** What one entry tried to save. */
function valuesOf(e: OutboxEntry, entity: Entity, local: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const sent = e.sent_body as MutationBody | null;
  if (sent) {
    for (const [k, v] of Object.entries(sent.set)) if (!META.has(k)) out[k] = v;
    return out;
  }
  const fields = e.op === 'create' ? DATA_FIELDS[entity] : e.fields;
  for (const f of fields) out[f] = local?.[f] ?? null;
  return out;
}

function kept(e: OutboxEntry): KeptEntry {
  return { entity: e.entity, row_id: e.row_id, op: e.op, fields: e.fields, expect: e.expect ?? null };
}

/**
 * Children of a refused create can never land: their entries move into the
 * parent's conflict (03-sync.md, section 11), and so on down the tree.
 */
function takeChildren(db: Q, entity: Entity, id: string, into: KeptEntry[], ids: string[], rows: Set<string>): void {
  for (const c of CHILDREN[entity]) {
    for (const child of listRows(db, c.entity, sql`${sql.identifier(c.field)} = ${id}`)) {
      const entries = entriesOf(db, child.id);
      if (entries.length === 0 || rows.has(child.id)) continue;
      rows.add(child.id);
      for (const e of entries) {
        into.push(kept(e));
        ids.push(e.mutation_id);
        db.delete(outbox).where(eq(outbox.seq, e.seq)).run();
      }
      if (entries.some((e) => e.op === 'create')) takeChildren(db, c.entity, child.id, into, ids, rows);
    }
  }
}

/** conflict or rejected: park the change (and the row's later changes) for the user. */
function park(db: Q, entity: Entity, entry: OutboxEntry, r: PushResult, now: string): void {
  const local = getRow(db, entity, entry.row_id);
  const removed = entriesOf(db, entry.row_id).filter((e) => e.seq >= entry.seq);
  const mine: Record<string, unknown> = {};
  for (const e of removed) Object.assign(mine, valuesOf(e, entity, local));
  for (const e of removed) db.delete(outbox).where(eq(outbox.seq, e.seq)).run();

  const entries = removed.map(kept);
  const mutationIds = removed.map((e) => e.mutation_id);
  const touched = new Set<string>([entry.row_id]);
  const refusedCreate = r.status === 'rejected' && removed.some((e) => e.op === 'create') && !r.row;
  if (refusedCreate) takeChildren(db, entity, entry.row_id, entries, mutationIds, touched);

  // A newer conflict on the same record replaces an older one (unless the older holds a create).
  for (const old of db
    .select()
    .from(sync_conflicts)
    .where(and(eq(sync_conflicts.row_id, entry.row_id), isNull(sync_conflicts.resolved_at)))
    .all()) {
    if (!old.entries.some((e) => e.op === 'create')) db.delete(sync_conflicts).where(eq(sync_conflicts.id, old.id)).run();
  }
  const reason = r.status === 'rejected' ? 'rejected' : (r.reason as 'edit_edit' | 'edit_deleted' | 'delete_edited' | 'has_children');
  db.insert(sync_conflicts)
    .values({
      id: newId(),
      entity,
      row_id: entry.row_id,
      reason,
      fields: r.fields ?? (r.status === 'rejected' ? entry.fields : []),
      mine,
      theirs: r.row ? wireOf(entity, r.row) : null,
      message: r.message ?? null,
      mutation_ids: mutationIds,
      entries,
      detected_at: now,
    })
    .run();
  // The record shows the version that won, so totals match every other device.
  if (r.row) copyServerRow(db, entity, r.row, new Set(), 'answer');
  for (const e of entries) if (isEntity(e.entity) && getRow(db, e.entity, e.row_id)) refreshStatus(db, e.entity, e.row_id);
  if (local) refreshStatus(db, entity, entry.row_id);
}

export interface PushApplied {
  /** mutation_ids answered deferred (skipped for the rest of this run). */
  deferred: string[];
  conflicts: number;
}

/** Step 6: apply all answers in one SQLite transaction. */
export function applyPushResults(db: Q, sent: MutationBody[], results: PushResult[], now: string): PushApplied {
  const byId = new Map(results.map((r) => [r.mutation_id, r]));
  if (results.length !== sent.length || sent.some((m) => !byId.has(m.mutation_id))) {
    throw new ApiError(200, 'bad_answer', 'The server did not answer every change; they will be sent again.');
  }
  return db.transaction((tx) => {
    const out: PushApplied = { deferred: [], conflicts: 0 };
    for (const body of sent) {
      const r = byId.get(body.mutation_id)!;
      const entry = tx.select().from(outbox).where(eq(outbox.mutation_id, body.mutation_id)).get();
      if (!entry || !isEntity(entry.entity)) continue; // moved into a parent's conflict earlier in this loop
      const entity = entry.entity;
      switch (r.status) {
        case 'applied':
        case 'unchanged':
          tx.delete(outbox).where(eq(outbox.seq, entry.seq)).run();
          if (r.row) copyServerRow(tx, entity, r.row, pendingFields(tx, entity, entry.row_id), 'answer');
          if (getRow(tx, entity, entry.row_id)) refreshStatus(tx, entity, entry.row_id);
          break;
        case 'deferred':
          tx.update(outbox)
            .set({ state: 'deferred', last_error: r.parent ? `${r.reason}: ${r.parent.entity} ${r.parent.id}` : (r.reason ?? 'deferred') })
            .where(eq(outbox.seq, entry.seq))
            .run();
          out.deferred.push(entry.mutation_id);
          break;
        case 'conflict':
        case 'rejected':
          park(tx, entity, entry, r, now);
          out.conflicts++;
          break;
      }
    }
    return out;
  });
}

