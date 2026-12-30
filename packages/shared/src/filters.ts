// The Transactions and Loans filters (2026-12-29), shared by the web and the
// phone: the starting values, whether the filters in effect differ from them
// ("Clear filters" shows only then), and the Transactions wallet and type
// rules, the same as the server's GET /api/transactions.
import type { Period } from './analytics';
import { defaultLoanFilters, type LoanFilters } from './loans';

/** The Transactions type filter: a kind, or (stage 5) every entry with a cost. */
export type TransactionTypeFilter = '' | 'expense' | 'income' | 'transfer' | 'cost';

/** The type choices in the web's order and words (the web's select and the phone's chips). */
export const TRANSACTION_TYPE_OPTIONS: ReadonlyArray<{ value: TransactionTypeFilter; label: string }> = [
  { value: '', label: 'All types' },
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'cost', label: 'With a cost' },
];

/** The first choice of the wallet filter. */
export const ALL_WALLETS = 'All wallets';

/** The Transactions filters: '' = every wallet, every type, no search. */
export interface TransactionFilters {
  walletId: string;
  kind: TransactionTypeFilter;
  period: Period;
  query: string;
}

/** This month, every wallet and type, no search (the Transactions tab's start). A year or day picked later starts on today's. */
export function defaultTransactionFilters(today: string): TransactionFilters {
  return { walletId: '', kind: '', period: { mode: 'month', month: today.slice(0, 7), year: today.slice(0, 4), day: today }, query: '' };
}

/**
 * The part of a period the filters use: its mode and that mode's dates. The
 * other fields are only kept so switching back finds the last pick, so they
 * never make the filters differ.
 */
export function periodInEffect(p: Period): string {
  switch (p.mode) {
    case 'year':
      return `year ${p.year ?? ''}`;
    case 'month':
      return `month ${p.month ?? ''}`;
    case 'day':
      return `day ${p.day ?? ''}`;
    case 'range':
      return `range ${p.from ?? ''} ${p.to ?? ''}`;
    default:
      return 'all';
  }
}

/** A search in effect: what was typed, spaces around it left out (only spaces = no search). */
const searchInEffect = (query: string): string => query.trim();

/** Whether the Transactions filters in effect differ from the start (defaultTransactionFilters): "Clear filters" shows only then. */
export function transactionFiltersChanged(f: TransactionFilters, today: string): boolean {
  const start = defaultTransactionFilters(today);
  return (
    f.walletId !== start.walletId ||
    f.kind !== start.kind ||
    periodInEffect(f.period) !== periodInEffect(start.period) ||
    searchInEffect(f.query) !== searchInEffect(start.query)
  );
}

/** Whether the Loans filters in effect differ from the start (defaultLoanFilters: open loans, every date, both sides, no search). */
export function loanFiltersChanged(f: LoanFilters, today: string): boolean {
  const start = defaultLoanFilters(today);
  return (
    f.type !== start.type ||
    f.status !== start.status ||
    periodInEffect(f.period) !== periodInEffect(start.period) ||
    searchInEffect(f.query) !== searchInEffect(start.query)
  );
}

/**
 * Whether an entry matches the wallet and type filters, as the server's GET
 * /api/transactions does: a wallet matches the wallet an entry leaves and the
 * wallet a transfer goes into; "With a cost" is every entry with a cost,
 * whatever its kind. '' matches every entry.
 */
export function matchesWalletAndType(
  t: { kind: string; wallet_id: string; to_wallet_id?: string | null; cost_minor: number },
  walletId: string,
  kind: TransactionTypeFilter,
): boolean {
  if (walletId && t.wallet_id !== walletId && t.to_wallet_id !== walletId) return false;
  if (kind === 'cost') return t.cost_minor > 0;
  return !kind || t.kind === kind;
}

/**
 * Whether an entry's cost counts in the totals with this wallet filter, the
 * rule of the web's History totals and dayNet (progress 2026-12-23): a cost
 * is paid by the wallet the entry leaves, so with a wallet picked only that
 * wallet's costs count; a transfer into it is listed, but its cost is the
 * other wallet's. '' = every cost counts.
 */
export function costCounts(t: { wallet_id: string }, walletId: string): boolean {
  return !walletId || t.wallet_id === walletId;
}
