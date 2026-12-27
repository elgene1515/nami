// Read endpoints for the web app: lists and computed totals (02-schema.md,
// section 6). Every list returns full wire rows (with server_seq), so the web
// can build an edit's `expect` from what it shows. Deleted rows are left out;
// archived rows are included (the screen decides whether to show them).
import { isCalendarDate, isIsoTimestamp, isUuid, limitWindow, type Entity, type ServerRow, type SpendingPeriod } from '@nami/shared';
import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Db } from '../db/client';
import { toWireRow } from '../db/rows';
import { sqlState } from '../db/sqlstate';
import { ApiError, badRequest } from '../errors';
import type { AppEnv } from '../app';
import { findUser } from '../auth/users';

type Raw = Record<string, unknown>;

const tooLarge = () =>
  new ApiError(
    422,
    'total_too_large',
    'A total is too large to show exactly (more than 90 trillion pesos). Check the amounts of your wallets, stashes and loans.',
  );

async function list(db: Db, entity: Entity, query: SQL): Promise<Array<{ row: ServerRow; extra: Raw }>> {
  let result;
  try {
    result = await db.execute(query);
  } catch (err) {
    // 22003: a SUM went past PostgreSQL's bigint range.
    if (sqlState(err) === '22003') throw tooLarge();
    throw err;
  }
  return (result.rows as Raw[]).map((r) => {
    const { row_data, ...extra } = r;
    return { row: toWireRow(entity, row_data as Raw), extra };
  });
}

/**
 * A total from the database as an exact JavaScript number (02-schema.md,
 * "Money types"; garp-stage1 S3). Anything past Number.MAX_SAFE_INTEGER would
 * be rounded, so it is refused with a clear error instead of shown wrong.
 */
export function total(v: unknown): number {
  if (v === null || v === undefined) return 0;
  const n = typeof v === 'bigint' ? Number(v) : Number(v);
  if (!Number.isSafeInteger(n) || (typeof v === 'bigint' && BigInt(n) !== v)) throw tooLarge();
  return n;
}
const num = total;

function uuidParam(value: string | undefined, name: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!isUuid(value)) throw badRequest(`${name} must be a lowercase UUID`);
  return value;
}

function dateParam(value: string | undefined, name: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (!isCalendarDate(value)) throw badRequest(`${name} must be a date like 2026-12-22`);
  return value;
}

/**
 * Stage 5: where the next page of transactions starts, "<occurred_on>|<created_at>|<id>"
 * of the last row of the page before (the list's order, newest first). A
 * cursor instead of an offset, so a row added or deleted meanwhile never
 * makes a row show twice or go missing. Times are compared to the
 * millisecond, as the wire carries them.
 */
function afterParam(value: string | undefined): { on: string; at: string; id: string } | undefined {
  if (value === undefined || value === '') return undefined;
  const [on, at, id, ...rest] = value.split('|');
  if (rest.length || !isCalendarDate(on) || !isIsoTimestamp(at) || !isUuid(id)) {
    throw badRequest('after must be "<occurred_on>|<created_at>|<id>" of the last row');
  }
  return { on, at, id };
}

export function readRoutes(db: Db, datasetId: string) {
  const r = new Hono<AppEnv>();

  r.get('/me', async (c) => {
    const user = await findUser(db, c.var.userId);
    if (!user) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
    return c.json({ user, dataset_id: datasetId });
  });

  r.get('/wallets', async (c) => {
    const rows = await list(
      db,
      'wallets',
      sql`SELECT to_jsonb(w) AS row_data,
                 b.balance_minor,
                 COALESCE(s.stashed_minor, 0)::bigint AS stashed_minor
            FROM wallets w
            JOIN wallet_balances b ON b.wallet_id = w.id
            LEFT JOIN (SELECT wallet_id, SUM(saved_minor)::bigint AS stashed_minor
                         FROM stash_wallet_totals WHERE user_id = ${c.var.userId}
                        GROUP BY wallet_id) s ON s.wallet_id = w.id
           WHERE w.user_id = ${c.var.userId} AND w.deleted_at IS NULL
           ORDER BY w.sort_order, w.name, w.id`,
    );
    return c.json({
      wallets: rows.map(({ row, extra }) => {
        const balance = num(extra.balance_minor);
        const stashed = num(extra.stashed_minor);
        return { ...row, balance_minor: balance, stashed_minor: stashed, available_minor: total(balance - stashed) };
      }),
    });
  });

  r.get('/categories', async (c) => {
    const kind = c.req.query('kind');
    if (kind !== undefined && kind !== 'expense' && kind !== 'income') throw badRequest('kind must be expense or income');
    const rows = await list(
      db,
      'categories',
      sql`SELECT to_jsonb(t) AS row_data FROM categories t
           WHERE t.user_id = ${c.var.userId} AND t.deleted_at IS NULL
             ${kind ? sql`AND t.kind = ${kind}` : sql``}
           ORDER BY t.kind, t.sort_order, t.name, t.id`,
    );
    return c.json({ categories: rows.map((x) => x.row) });
  });

  r.get('/transactions', async (c) => {
    const from = dateParam(c.req.query('from'), 'from');
    const to = dateParam(c.req.query('to'), 'to');
    const walletId = uuidParam(c.req.query('wallet_id'), 'wallet_id');
    const categoryId = uuidParam(c.req.query('category_id'), 'category_id');
    const kind = c.req.query('kind');
    if (kind !== undefined && !['expense', 'income', 'transfer'].includes(kind)) {
      throw badRequest('kind must be expense, income or transfer');
    }
    const limitRaw = Number(c.req.query('limit') ?? 200);
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 1000) throw badRequest('limit must be 1 to 1000');
    // Stage 5: only transactions with a cost (a fee), and the next page after a cursor.
    const hasCost = c.req.query('has_cost');
    if (hasCost !== undefined && hasCost !== '1') throw badRequest('has_cost must be 1 when given');
    const after = afterParam(c.req.query('after'));
    const rows = await list(
      db,
      'transactions',
      sql`SELECT to_jsonb(t) AS row_data FROM transactions t
           WHERE t.user_id = ${c.var.userId} AND t.deleted_at IS NULL
             ${from ? sql`AND t.occurred_on >= ${from}` : sql``}
             ${to ? sql`AND t.occurred_on <= ${to}` : sql``}
             ${walletId ? sql`AND (t.wallet_id = ${walletId} OR t.to_wallet_id = ${walletId})` : sql``}
             ${categoryId ? sql`AND t.category_id = ${categoryId}` : sql``}
             ${kind ? sql`AND t.kind = ${kind}` : sql``}
             ${hasCost ? sql`AND t.cost_minor > 0` : sql``}
             ${after ? sql`AND (t.occurred_on, date_trunc('milliseconds', t.created_at), t.id) < (${after.on}::date, ${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
           ORDER BY t.occurred_on DESC, date_trunc('milliseconds', t.created_at) DESC, t.id DESC
           LIMIT ${limitRaw}`,
    );
    return c.json({ transactions: rows.map((x) => x.row) });
  });

  /**
   * Stage 4: income and expenses added up per month and category (the same
   * rows as flowRows() in packages/shared/src/analytics.ts makes on the
   * phone). Transfers are left out. from/to are optional calendar dates.
   * Stage 5: plus one 'cost' row per month: the costs of every kind,
   * transfers too (category_id null).
   */
  r.get('/summary', async (c) => {
    const from = dateParam(c.req.query('from'), 'from');
    const to = dateParam(c.req.query('to'), 'to');
    let result;
    try {
      result = await db.execute(
        sql`SELECT month, kind, category_id, total_minor, count FROM (
              SELECT to_char(t.occurred_on, 'YYYY-MM') AS month, t.kind, t.category_id,
                     SUM(t.amount_minor)::bigint AS total_minor, COUNT(*)::int AS count
                FROM transactions t
               WHERE t.user_id = ${c.var.userId} AND t.deleted_at IS NULL AND t.kind IN ('income', 'expense')
                 ${from ? sql`AND t.occurred_on >= ${from}` : sql``}
                 ${to ? sql`AND t.occurred_on <= ${to}` : sql``}
               GROUP BY 1, 2, 3
              UNION ALL
              SELECT to_char(t.occurred_on, 'YYYY-MM'), 'cost', NULL::uuid,
                     SUM(t.cost_minor)::bigint, COUNT(*)::int
                FROM transactions t
               WHERE t.user_id = ${c.var.userId} AND t.deleted_at IS NULL AND t.cost_minor > 0
                 ${from ? sql`AND t.occurred_on >= ${from}` : sql``}
                 ${to ? sql`AND t.occurred_on <= ${to}` : sql``}
               GROUP BY 1
            ) f
             ORDER BY month, kind COLLATE "C", category_id NULLS FIRST`,
      );
    } catch (err) {
      if (sqlState(err) === '22003') throw tooLarge();
      throw err;
    }
    const rows = (result.rows as Raw[]).map((r) => ({
      month: String(r.month),
      kind: r.kind as 'income' | 'expense' | 'cost',
      category_id: (r.category_id as string | null) ?? null,
      total_minor: total(r.total_minor),
      count: Number(r.count),
    }));
    return c.json({ rows });
  });

  /**
   * Stage 5: the spending limits, each with the window it counts for the
   * given today (the device's date; weeks run Monday to Sunday) and the
   * spending in it: expense amounts plus every cost, in the limit's category
   * when it has one. Same numbers as limitsProgress() on the phone.
   */
  r.get('/spending-limits', async (c) => {
    const today = dateParam(c.req.query('today'), 'today');
    if (!today) throw badRequest('today must be a date like 2026-12-22');
    const userId = c.var.userId;
    const limits = await list(
      db,
      'spending_limits',
      sql`SELECT to_jsonb(l) AS row_data FROM spending_limits l
           WHERE l.user_id = ${userId} AND l.deleted_at IS NULL
           ORDER BY l.created_at, l.id`,
    );
    const out = [];
    for (const { row } of limits) {
      const w = limitWindow(
        { period: row.period as SpendingPeriod, starts_on: (row.starts_on as string | null) ?? null, ends_on: (row.ends_on as string | null) ?? null },
        today,
      );
      const categoryId = (row.category_id as string | null) ?? null;
      let result;
      try {
        result = await db.execute(
          sql`SELECT COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_minor ELSE 0 END + t.cost_minor), 0)::bigint AS spent
                FROM transactions t
               WHERE t.user_id = ${userId} AND t.deleted_at IS NULL
                 AND t.occurred_on >= ${w.from} AND t.occurred_on <= ${w.to}
                 ${categoryId ? sql`AND t.category_id = ${categoryId}` : sql``}`,
        );
      } catch (err) {
        if (sqlState(err) === '22003') throw tooLarge();
        throw err;
      }
      out.push({ ...row, from: w.from, to: w.to, spent_minor: total((result.rows[0] as Raw | undefined)?.spent) });
    }
    return c.json({ limits: out });
  });

  r.get('/stashes', async (c) => {
    const userId = c.var.userId;
    const rows = await list(
      db,
      'stashes',
      sql`SELECT to_jsonb(s) AS row_data,
                 COALESCE((SELECT SUM(v.saved_minor) FROM stash_wallet_totals v WHERE v.stash_id = s.id), 0)::bigint
                   AS saved_minor,
                 COALESCE((SELECT jsonb_agg(jsonb_build_object('wallet_id', v.wallet_id, 'saved_minor', v.saved_minor)
                                            ORDER BY v.wallet_id)
                             FROM stash_wallet_totals v WHERE v.stash_id = s.id), '[]'::jsonb) AS by_wallet
            FROM stashes s
           WHERE s.user_id = ${userId} AND s.deleted_at IS NULL
           ORDER BY s.sort_order, s.name, s.id`,
    );
    return c.json({
      stashes: rows.map(({ row, extra }) => ({
        ...row,
        saved_minor: num(extra.saved_minor),
        by_wallet: (extra.by_wallet as Array<{ wallet_id: string; saved_minor: unknown }>).map((b) => ({
          wallet_id: b.wallet_id,
          saved_minor: num(b.saved_minor),
        })),
      })),
    });
  });

  r.get('/stashes/:id/movements', async (c) => {
    const id = uuidParam(c.req.param('id'), 'id')!;
    const rows = await list(
      db,
      'stash_movements',
      sql`SELECT to_jsonb(t) AS row_data FROM stash_movements t
           WHERE t.user_id = ${c.var.userId} AND t.stash_id = ${id} AND t.deleted_at IS NULL
           ORDER BY t.occurred_on DESC, t.created_at DESC, t.id DESC`,
    );
    return c.json({ movements: rows.map((x) => x.row) });
  });

  r.get('/loans', async (c) => {
    const rows = await list(
      db,
      'loans',
      sql`SELECT to_jsonb(l) AS row_data, b.outstanding_minor,
                 COALESCE(f.charged_minor, 0)::bigint AS charged_minor,
                 COALESCE(f.settled_minor, 0)::bigint AS settled_minor
            FROM loans l
            JOIN loan_balances b ON b.loan_id = l.id
            LEFT JOIN (SELECT loan_id,
                              SUM(amount_minor) FILTER (WHERE kind = 'charge') AS charged_minor,
                              SUM(amount_minor) FILTER (WHERE kind <> 'charge') AS settled_minor
                         FROM loan_entries
                        WHERE user_id = ${c.var.userId} AND deleted_at IS NULL
                        GROUP BY loan_id) f ON f.loan_id = l.id
           WHERE l.user_id = ${c.var.userId} AND l.deleted_at IS NULL
           ORDER BY l.started_on DESC, l.created_at DESC, l.id DESC`,
    );
    return c.json({
      loans: rows.map(({ row, extra }) => {
        const outstanding = num(extra.outstanding_minor);
        return {
          ...row,
          outstanding_minor: outstanding,
          settled: outstanding <= 0,
          // Stage 4 (Loans tab, "owed vs settled"): same numbers as loanFigures() in the shared ledger.
          charged_minor: num(extra.charged_minor),
          settled_minor: num(extra.settled_minor),
        };
      }),
    });
  });

  r.get('/loans/:id/entries', async (c) => {
    const id = uuidParam(c.req.param('id'), 'id')!;
    const rows = await list(
      db,
      'loan_entries',
      sql`SELECT to_jsonb(t) AS row_data FROM loan_entries t
           WHERE t.user_id = ${c.var.userId} AND t.loan_id = ${id} AND t.deleted_at IS NULL
           ORDER BY t.occurred_on DESC, t.created_at DESC, t.id DESC`,
    );
    return c.json({ entries: rows.map((x) => x.row) });
  });

  return r;
}
