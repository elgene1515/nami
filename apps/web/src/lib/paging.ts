// Stage 5: the web's History shows pages of PAGE_SIZE rows with Prev / Next
// and "Page x of y". The filters, the search, the totals and the charts work
// on every match (NamiApi.allTransactions); only the list is cut into pages.
import { costCounts } from '@nami/shared';
import { safeSum } from './format';

export const PAGE_SIZE = 50;

export interface Paged<T> {
  rows: T[];
  /** 1-based, kept between 1 and `pages` */
  page: number;
  /** at least 1, even for no rows */
  pages: number;
  /** 1-based position of the first and last row shown (0 and 0 for no rows) */
  first: number;
  last: number;
  total: number;
}

/** One page of the rows; a page number out of range shows the nearest page. */
export function pageOf<T>(all: readonly T[], page: number, size: number = PAGE_SIZE): Paged<T> {
  const pages = Math.max(1, Math.ceil(all.length / size));
  const p = Math.min(pages, Math.max(1, Number.isFinite(page) ? Math.floor(page) : 1));
  const start = (p - 1) * size;
  const rows = all.slice(start, start + size);
  return { rows, page: p, pages, first: rows.length ? start + 1 : 0, last: start + rows.length, total: all.length };
}

/** Rows grouped by day, in the order they come (the list is newest first). */
export function byDay<T extends { occurred_on: string }>(rows: readonly T[]): Array<[string, T[]]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const list = out.get(r.occurred_on);
    if (list) list.push(r);
    else out.set(r.occurred_on, [r]);
  }
  return [...out.entries()];
}

/**
 * The History totals of every match: income and expense amounts, and the
 * costs. A transfer's cost is paid by the wallet it leaves (ledger.ts
 * payingDelta), so with a wallet picked only the costs that wallet paid
 * count; a transfer into it is listed, but its cost is the other wallet's.
 * null when a total is too large to show exactly.
 */
export function historyTotals(
  rows: ReadonlyArray<{ kind: string; wallet_id: string; amount_minor: number; cost_minor: number }>,
  walletId?: string,
): { income: number | null; expense: number | null; cost: number | null } {
  return {
    income: safeSum(rows.filter((t) => t.kind === 'income').map((t) => t.amount_minor)),
    expense: safeSum(rows.filter((t) => t.kind === 'expense').map((t) => t.amount_minor)),
    // The shared rule the phone uses too (costCounts, 2026-12-29).
    cost: safeSum(rows.filter((t) => costCounts(t, walletId ?? '')).map((t) => t.cost_minor)),
  };
}
