// Activity's filters while the app runs (garp-history-by-day S2):
// "View all transactions" draws All transactions in Activity's place, so Back
// (or Android's back button) draws Activity again; it starts from what it had
// instead of this month and no search. Per signed-in user, in memory only (a
// new start of the app begins again with this month). Since 2026-12-29 the
// wallet and the type too (the web's filters, packages/shared/src/filters.ts),
// and All transactions keeps it as well (P14), so Back shows the filters as they
// were there, the way the web's "Back to Transactions" link does.
import { transactionFiltersChanged, type TransactionFilters } from '@nami/shared';

/** The dates, the search, the wallet ('' = all) and the type ('' = all). */
export type ActivityChoice = TransactionFilters;

const last = new Map<string, ActivityChoice>();

export function rememberActivity(userId: string, choice: ActivityChoice): void {
  last.set(userId, choice);
}

export function rememberedActivity(userId: string): ActivityChoice | null {
  return last.get(userId) ?? null;
}

/** Back at the start (cleared, or put back by hand): nothing kept, so the next Activity follows today again (2026-12-29). */
export function forgetActivity(userId: string): void {
  last.delete(userId);
}

/**
 * The one rule Activity and All transactions both use (P14, 2026-12-29): filters that differ from the start
 * (the same test that shows "Clear filters") are kept; filters back at the start are forgotten.
 */
export function keepActivity(userId: string, choice: ActivityChoice, today: string): void {
  if (transactionFiltersChanged(choice, today)) rememberActivity(userId, choice);
  else forgetActivity(userId);
}
