// The Loans list's filters while the app runs (2026-12-28): opening a person
// or a loan draws that screen in the list's place, so Back (or Android's back
// button) draws the list again; it starts from the search and filters it had
// instead of the default (open loans). Per signed-in user, in memory only (a
// new start of the app begins again with the default), like Activity's dates
// and search (activityMemory.ts).
import type { LoanFilters } from '@nami/shared';

const last = new Map<string, LoanFilters>();

export function rememberLoanFilters(userId: string, filters: LoanFilters): void {
  last.set(userId, filters);
}

export function rememberedLoanFilters(userId: string): LoanFilters | null {
  return last.get(userId) ?? null;
}
