// POST /sync/push, server side (03-sync.md, section 6).
import {
  CHILDREN,
  PushRequestSchema,
  REFERENCES,
  cleanMutation,
  decide,
  isEntity,
  nowIso,
  validateRow,
  type Entity,
  type PushMutation,
  type PushResponse,
  type PushResult,
  type PushStatus,
  type ServerRow,
} from '@nami/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { insertRow, loadOwnRow, loadRowForWrite, updateRow } from '../db/rows';
import { isDataError, sqlMessage } from '../db/sqlstate';
import { sync_mutations, user_sync_counters } from '../db/schema';
import { badRequest } from '../errors';
import { checkVersionAndDataset, notePush, registerDevice } from './devices';

export interface PushOptions {
  datasetId: string;
  minSchemaVersion: number;
}

interface Ctx {
  tx: Tx;
  userId: string;
  deviceId: string;
}

type Ref = { entity: Entity; id: string };
type Values = Record<string, unknown>;

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const key = (r: Ref) => `${r.entity}:${r.id}`;

export async function handlePush(db: Db, userId: string, body: unknown, opts: PushOptions): Promise<PushResponse> {
  // Step 1: request shape (at most 100 mutations).
  const parsed = PushRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      'Bad push request',
      parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
    );
  }
  const req = parsed.data;
  // Step 2: app version and dataset.
  checkVersionAndDataset(req.schema_version, req.dataset_id, opts);

  const results = await db.transaction(async (tx) => {
    // Step 3: the device belongs to this user (403 otherwise; rolls back).
    await registerDevice(tx, userId, req.device_id, req.platform);
    // Step 4: lock the user. From here until COMMIT no other write for this user runs.
    await tx.insert(user_sync_counters).values({ user_id: userId }).onConflictDoNothing();
    await tx.execute(sql`SELECT last_seq FROM user_sync_counters WHERE user_id = ${userId} FOR UPDATE`);

    const ctx: Ctx = { tx, userId, deviceId: req.device_id };
    const out: PushResult[] = [];
    // Step 5: each mutation in the order sent, each in its own savepoint.
    for (const m of req.mutations) out.push(await processInSavepoint(ctx, withAddedFieldDefaults(m)));
    // Step 6.
    await notePush(tx, req.device_id);
    return out;
  });

  return { server_time: nowIso(), dataset_id: opts.datasetId, results };
}

/**
 * Fields added to a synced table after older apps could queue changes, with
 * the only value those apps ever saw (garp-stage5 S2). A delete expects every
 * meaning field the app knew when it queued it, so a delete queued on a
 * stage 4 phone has no transactions.cost_minor, and after the update it is
 * sent exactly as queued (sent_body is frozen at the first try). The missing
 * value means what that phone saw: 0 (migration 0006 gave every older row a
 * cost of 0). So a cost set meanwhile on another device is still a
 * delete_edited conflict, and a stage 5 app, which always sends the field, is
 * checked exactly as before. Creates get the same values from CREATE_DEFAULTS.
 *
 * SCHEMA_VERSION 4 (migration 0007): title and items, which every older row
 * has as null. Updates get the missing values too now: an amount change must
 * also expect the items (FIELD_GROUPS), and an update an older app queued
 * never has them. With the filled-in null, items added meanwhile on another
 * device make that update an edit_edit conflict instead of leaving an amount
 * that no longer matches the items. A filled-in field the update does not
 * change or belong with is never checked (decide).
 */
const ADDED_FIELDS: Partial<Record<Entity, Readonly<Record<string, unknown>>>> = {
  transactions: { cost_minor: 0, title: null, items: null },
};

/** A delete or update whose expect lacks a field added later expects that field's old value; anything else is returned as it is. */
export function withAddedFieldDefaults(m: PushMutation): PushMutation {
  const added = ADDED_FIELDS[m.entity];
  if (m.op === 'create' || !added || m.expect === null || typeof m.expect !== 'object') return m;
  const expect = m.expect;
  const missing = Object.entries(added).filter(([f]) => !has(expect, f));
  if (missing.length === 0) return m;
  return { ...m, expect: { ...expect, ...Object.fromEntries(missing) } };
}

/**
 * Runs one mutation in a savepoint (garp-stage1 S1). If the database refuses
 * its values (SQLSTATE class 22, 23502 or 23514), only that mutation is rolled back: it
 * is answered and logged as `rejected`, so a retry gets the same answer, and
 * the rest of the batch goes on. Any other error still fails the whole push.
 */
async function processInSavepoint(ctx: Ctx, m: PushMutation): Promise<PushResult> {
  try {
    return await ctx.tx.transaction((sp) => processMutation({ ...ctx, tx: sp }, m));
  } catch (err) {
    if (!isDataError(err)) throw err;
    const row = await loadOwnRow(ctx.tx, m.entity, m.id, ctx.userId);
    const message = `The database refused this change: ${sqlMessage(err).slice(0, 200)}`;
    return finish(ctx, m, { status: 'rejected', reason: 'validation', message }, row);
  }
}

async function processMutation(ctx: Ctx, m: PushMutation): Promise<PushResult> {
  const { tx, userId } = ctx;
  const entity = m.entity;

  // 5.1 Seen before? Same answer again, nothing applied twice.
  const [seen] = await tx
    .select()
    .from(sync_mutations)
    .where(and(eq(sync_mutations.user_id, userId), eq(sync_mutations.mutation_id, m.mutation_id)));
  if (seen) {
    // garp-stage1 N2: the same mutation_id for another row is a client bug;
    // answer it plainly (not logged) instead of replaying the other row's answer.
    if (seen.entity !== m.entity || seen.row_id !== m.id) {
      return {
        mutation_id: m.mutation_id,
        status: 'rejected',
        reason: 'validation',
        message: 'This mutation_id was already used for another change. Send this change with a new mutation_id.',
        row: null,
      };
    }
    const detail = seen.detail ?? {};
    const row =
      isEntity(seen.entity) && detail.reason !== 'forbidden'
        ? await loadOwnRow(tx, seen.entity, seen.row_id, userId)
        : null;
    const result: PushResult = { mutation_id: m.mutation_id, status: seen.outcome, row, replayed: true };
    if (detail.reason) result.reason = detail.reason;
    if (detail.fields) result.fields = detail.fields;
    if (detail.message) result.message = detail.message;
    if (detail.restored?.length) result.restored = detail.restored as Ref[];
    return result;
  }

  // 5.2 Shape checks (the shared contract).
  const clean = cleanMutation(m, userId);

  // 5.3 The current row, locked until COMMIT. Another user's row is never locked, changed or shown.
  const stored = await loadRowForWrite(tx, entity, m.id, userId);
  if (stored && stored.user_id !== userId) {
    return finish(ctx, m, { status: 'rejected', reason: 'forbidden', message: 'This ID belongs to another user.' }, null);
  }
  const cur = stored?.row ?? null;
  if (!clean.ok) {
    return finish(ctx, m, { status: 'rejected', reason: 'validation', message: clean.errors.join('; ') }, cur);
  }

  // 5.4 Decide (shared code).
  const d = decide(entity, m.op, cur, clean.set, clean.expect);
  if (d.kind === 'deferred') {
    return { mutation_id: m.mutation_id, status: 'deferred', reason: d.reason, row: null };
  }
  if (d.kind === 'unchanged') return finish(ctx, m, { status: 'unchanged' }, cur);
  if (d.kind === 'conflict') {
    return finish(ctx, m, { status: 'conflict', reason: d.reason, fields: d.fields }, cur);
  }

  // What will be written.
  let values: Values;
  let merged: Values;
  if (m.op === 'create') {
    values = { ...clean.set, id: m.id };
    merged = values;
  } else {
    values = {};
    for (const f of d.fields) values[f] = clean.set[f];
    if (has(clean.set, 'updated_at')) values.updated_at = clean.set.updated_at;
    const { server_seq: _seq, ...current } = cur!;
    merged = { ...current, ...values };
    // The row as a whole must still follow the contract (e.g. a transfer keeps its shape).
    const whole = validateRow(entity, merged);
    if (!whole.ok) {
      return finish(ctx, m, { status: 'rejected', reason: 'validation', message: (whole.errors ?? []).join('; ') }, cur);
    }
  }
  const restoring = m.op === 'update' && cur!.deleted_at !== null && has(values, 'deleted_at') && values.deleted_at === null;

  // Rule 9 (garp-stage1 S2): a parent that still has live children is not
  // deleted. The deleting device did not know about them (it deletes or moves
  // its own children first), so it gets a conflict, as for delete_edited.
  if (cur && cur.deleted_at === null && merged.deleted_at !== null && merged.deleted_at !== undefined) {
    const children = await liveChildren(ctx, entity, m.id);
    if (children) return finish(ctx, m, { status: 'conflict', reason: 'has_children', fields: [], message: children }, cur);
  }

  // 5.5 Parents: must exist for this user; a deleted parent comes back (rule 8).
  const checkAll = m.op === 'create' || restoring;
  const refs: Ref[] =
    m.op === 'delete'
      ? []
      : REFERENCES[entity]
          .filter((r) => merged[r.field] !== null && merged[r.field] !== undefined)
          .filter((r) => checkAll || has(values, r.field))
          .map((r) => ({ entity: r.entity, id: String(merged[r.field]) }));
  const plan: ParentPlan = { rows: new Map(), toRestore: [] };
  await planParents(ctx, refs, merged.deleted_at === null, plan);
  if (plan.missing) {
    return { mutation_id: m.mutation_id, status: 'deferred', reason: 'parent_missing', parent: plan.missing, row: cur };
  }

  // 5.6 Rules across rows. Decided before anything is written. A create is
  // checked in full; an update or restore only for the links it changes.
  if (m.op !== 'delete') {
    const broken = await crossRowRule(ctx, entity, merged, m.op === 'create' ? null : values, plan.rows);
    if (broken) return finish(ctx, m, { status: 'rejected', reason: 'rule', message: broken }, cur);
  }

  // 5.7 Write: restored parents first (oldest ancestor first), then the row.
  const at = nowIso();
  for (const p of plan.toRestore) {
    await updateRow(tx, p.entity, p.id, { deleted_at: null, updated_at: at }, ctx.deviceId);
  }
  const row =
    m.op === 'create'
      ? await insertRow(tx, entity, values, ctx.deviceId)
      : await updateRow(tx, entity, m.id, values, ctx.deviceId);

  // 5.8 Log (same transaction).
  const extra = plan.toRestore.length ? { restored: plan.toRestore } : {};
  return finish(ctx, m, { status: 'applied', ...extra }, row);
}

/** Logs the outcome in sync_mutations (same transaction) and builds the result. */
async function finish(
  ctx: Ctx,
  m: PushMutation,
  r: { status: Exclude<PushStatus, 'deferred'>; reason?: string; fields?: string[]; message?: string; restored?: Ref[] },
  row: ServerRow | null,
): Promise<PushResult> {
  const detail: NonNullable<typeof sync_mutations.$inferInsert.detail> = {};
  if (r.reason) detail.reason = r.reason;
  if (r.fields) detail.fields = r.fields;
  if (r.message) detail.message = r.message;
  if (r.restored) detail.restored = r.restored;
  await ctx.tx.insert(sync_mutations).values({
    user_id: ctx.userId,
    mutation_id: m.mutation_id,
    device_id: ctx.deviceId,
    entity: m.entity,
    row_id: m.id,
    outcome: r.status,
    result_seq: row?.server_seq ?? null,
    detail: Object.keys(detail).length ? detail : null,
  });
  return { mutation_id: m.mutation_id, ...r, row };
}

const CHILD_WORDS: Record<Entity, [string, string]> = {
  wallets: ['wallet', 'wallets'],
  categories: ['category', 'categories'],
  transactions: ['transaction', 'transactions'],
  stashes: ['stash', 'stashes'],
  stash_movements: ['stash movement', 'stash movements'],
  loans: ['loan', 'loans'],
  loan_entries: ['loan entry', 'loan entries'],
  spending_limits: ['spending limit', 'spending limits'],
};

/** "Not deleted: it still has 2 transactions. ...", or null when nothing live points at the row. */
async function liveChildren(ctx: Ctx, entity: Entity, id: string): Promise<string | null> {
  const counts = new Map<Entity, number>();
  for (const c of CHILDREN[entity]) {
    const res = await ctx.tx.execute(
      sql`SELECT count(*)::int AS n FROM ${sql.identifier(c.entity)}
           WHERE user_id = ${ctx.userId} AND ${sql.identifier(c.field)} = ${id} AND deleted_at IS NULL`,
    );
    const n = Number((res.rows[0] as { n: unknown } | undefined)?.n ?? 0);
    if (n) counts.set(c.entity, (counts.get(c.entity) ?? 0) + n);
  }
  if (!counts.size) return null;
  const parts = [...counts].map(([e, n]) => `${n} ${CHILD_WORDS[e][n === 1 ? 0 : 1]}`);
  return `Not deleted: it still has ${parts.join(' and ')}. Delete or move them first, or archive it.`;
}

interface ParentPlan {
  rows: Map<string, ServerRow>;
  toRestore: Ref[];
  missing?: Ref;
}

/**
 * Looks up each parent (locked until COMMIT). A missing parent stops the plan;
 * a deleted one is queued for restoring after its own parents (walk up).
 * Nothing is written here.
 */
async function planParents(ctx: Ctx, refs: Ref[], restore: boolean, plan: ParentPlan): Promise<void> {
  for (const ref of refs) {
    if (plan.rows.has(key(ref))) continue;
    const stored = await loadRowForWrite(ctx.tx, ref.entity, ref.id, ctx.userId);
    if (!stored || stored.user_id !== ctx.userId) {
      plan.missing = ref;
      return;
    }
    plan.rows.set(key(ref), stored.row);
    if (restore && stored.row.deleted_at !== null) {
      const up = REFERENCES[ref.entity]
        .filter((r) => stored.row[r.field] !== null && stored.row[r.field] !== undefined)
        .map((r) => ({ entity: r.entity, id: String(stored.row[r.field]) }));
      await planParents(ctx, up, true, plan);
      if (plan.missing) return;
      plan.toRestore.push(ref);
    }
  }
}

/**
 * Same currency across linked rows, and a category's kind matching the
 * transaction (03-sync.md, section 6, step 5.6). Returns the broken rule or null.
 * @param changed the fields this update writes, or null for a create (check everything)
 */
async function crossRowRule(
  ctx: Ctx,
  entity: Entity,
  row: Values,
  changed: Values | null,
  known: Map<string, ServerRow>,
): Promise<string | null> {
  const touches = (...fields: string[]) => changed === null || fields.some((f) => has(changed, f));
  const get = async (e: Entity, id: unknown): Promise<ServerRow | null> => {
    if (typeof id !== 'string') return null;
    return known.get(key({ entity: e, id })) ?? (await loadOwnRow(ctx.tx, e, id, ctx.userId));
  };
  const currency = (r: ServerRow | null) => (r ? String(r.currency_code) : null);

  switch (entity) {
    case 'transactions': {
      if (row.kind === 'transfer' && touches('kind', 'wallet_id', 'to_wallet_id')) {
        const a = currency(await get('wallets', row.wallet_id));
        const b = currency(await get('wallets', row.to_wallet_id));
        if (a && b && a !== b) return `A transfer needs two wallets with the same currency (${a} and ${b}).`;
      }
      if (row.category_id && touches('kind', 'category_id')) {
        const c = await get('categories', row.category_id);
        if (c && c.kind !== row.kind) return `The category "${String(c.name)}" is for ${String(c.kind)}, not ${String(row.kind)}.`;
      }
      return null;
    }
    case 'stash_movements': {
      if (!touches('stash_id', 'wallet_id')) return null;
      const s = currency(await get('stashes', row.stash_id));
      const w = currency(await get('wallets', row.wallet_id));
      return s && w && s !== w ? `The stash (${s}) and the wallet (${w}) must use the same currency.` : null;
    }
    case 'loans': {
      if (!row.wallet_id || !touches('wallet_id', 'currency_code')) return null;
      const w = currency(await get('wallets', row.wallet_id));
      return w && w !== row.currency_code ? `The loan (${String(row.currency_code)}) and its wallet (${w}) must use the same currency.` : null;
    }
    case 'loan_entries': {
      if (!row.wallet_id || !touches('wallet_id', 'loan_id', 'kind')) return null;
      const l = currency(await get('loans', row.loan_id));
      const w = currency(await get('wallets', row.wallet_id));
      return l && w && l !== w ? `The payment's wallet (${w}) must use the loan's currency (${l}).` : null;
    }
    case 'spending_limits': {
      // Stage 5: a limit counts spending, so only an expense category fits.
      if (!row.category_id || !touches('category_id')) return null;
      const c = await get('categories', row.category_id);
      return c && c.kind !== 'expense' ? `A spending limit needs an expense category; "${String(c.name)}" is for ${String(c.kind)}.` : null;
    }
    default:
      return null;
  }
}
