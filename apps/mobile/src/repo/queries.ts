// What the screens read. Totals are computed with the shared ledger functions
// (the same numbers as the API's SQL views; 02-schema.md, section 6), never stored.
import {
  limitsProgress,
  loanOutstanding,
  stashSaved,
  walletSummaries,
  type LedgerInput,
  type LimitProgress,
  type LimitRowLike,
  type LimitTransaction,
} from '@nami/shared';
import { sql } from 'drizzle-orm';
import { listRows } from '../db/rows';
import type { LocalRow, Q } from '../db/types';

const LIVE = sql`deleted_at IS NULL`;
const BY_ORDER = sql`sort_order, name COLLATE NOCASE, id`;

export function ledgerInput(db: Q): LedgerInput {
  return {
    wallets: listRows(db, 'wallets') as unknown as LedgerInput['wallets'],
    transactions: listRows(db, 'transactions') as unknown as LedgerInput['transactions'],
    loans: listRows(db, 'loans') as unknown as LedgerInput['loans'],
    loan_entries: listRows(db, 'loan_entries') as unknown as LedgerInput['loan_entries'],
    stashes: listRows(db, 'stashes') as unknown as LedgerInput['stashes'],
    stash_movements: listRows(db, 'stash_movements') as unknown as LedgerInput['stash_movements'],
  };
}

export type WalletView = LocalRow & { balance_minor: number; stashed_minor: number; available_minor: number };

export function walletsView(db: Q, includeArchived = false): WalletView[] {
  const totals = new Map(walletSummaries(ledgerInput(db)).map((s) => [s.wallet_id, s]));
  return listRows(db, 'wallets', LIVE, BY_ORDER)
    .filter((w) => includeArchived || !w.archived_at)
    .map((w) => {
      const t = totals.get(w.id);
      return { ...w, balance_minor: t?.balance_minor ?? 0, stashed_minor: t?.stashed_minor ?? 0, available_minor: t?.available_minor ?? 0 };
    });
}

export function categoriesView(db: Q, kind?: 'expense' | 'income', includeArchived = false): LocalRow[] {
  return listRows(db, 'categories', kind ? sql`${LIVE} AND kind = ${kind}` : LIVE, BY_ORDER).filter((c) => includeArchived || !c.archived_at);
}

export function transactionsView(db: Q, limit = 200): LocalRow[] {
  return listRows(db, 'transactions', LIVE, sql`occurred_on DESC, created_at DESC, id DESC LIMIT ${limit}`);
}

/** Live transactions in a category (for the category delete with move). */
export function transactionsInCategory(db: Q, categoryId: string): number {
  return listRows(db, 'transactions', sql`${LIVE} AND category_id = ${categoryId}`).length;
}

export type StashView = LocalRow & { saved_minor: number };

export function stashesView(db: Q, includeArchived = false): StashView[] {
  const saved = stashSaved(ledgerInput(db));
  return listRows(db, 'stashes', LIVE, BY_ORDER)
    .filter((s) => includeArchived || !s.archived_at)
    .map((s) => ({ ...s, saved_minor: saved.get(s.id) ?? 0 }));
}

export function movementsOf(db: Q, stashId: string): LocalRow[] {
  return listRows(db, 'stash_movements', sql`${LIVE} AND stash_id = ${stashId}`, sql`occurred_on DESC, created_at DESC`);
}

export type LoanView = LocalRow & { outstanding_minor: number };

export function loansView(db: Q, includeArchived = false): LoanView[] {
  const outstanding = loanOutstanding(ledgerInput(db));
  return listRows(db, 'loans', LIVE, sql`started_on DESC, created_at DESC`)
    .filter((l) => includeArchived || !l.archived_at)
    .map((l) => ({ ...l, outstanding_minor: outstanding.get(l.id) ?? 0 }));
}

/** Stage 5: a spending limit as the screens use it. */
export type LimitView = LocalRow & LimitRowLike;

/** Stage 5: every live spending limit with its spending in today's window (oldest first). */
export function limitsView(db: Q, today: string): Array<LimitProgress<LimitView>> {
  const limits = listRows(db, 'spending_limits', LIVE, sql`created_at, id`) as LimitView[];
  if (!limits.length) return [];
  const txs = listRows(db, 'transactions', LIVE) as unknown as LimitTransaction[];
  return limitsProgress(limits, txs, today);
}

/** Stage 5: live spending limits on a category (for the category delete). */
export function limitsOnCategory(db: Q, categoryId: string): number {
  return listRows(db, 'spending_limits', sql`${LIVE} AND category_id = ${categoryId}`).length;
}

export function loanEntriesOf(db: Q, loanId: string): LocalRow[] {
  return listRows(db, 'loan_entries', sql`${LIVE} AND loan_id = ${loanId}`, sql`occurred_on DESC, created_at DESC`);
}
