// The Loans list filters on the web (2026-12-28): the search, the start
// dates, the type and the status, kept for this browser session per signed-in
// user, so opening a person or a loan and coming back (Back, "← Loans", the
// tab or the menu) shows the same list. The same kind of store as the
// Transactions filters (sessionStorage, or memory when the browser blocks it):
// they clear when the browser tab closes, and another user has their own.
import {
  LOAN_STATUS_FILTERS,
  LOAN_TYPE_FILTERS,
  defaultLoanFilters,
  type LoanFilters,
  type LoanStatusFilter,
  type LoanTypeFilter,
  type PeriodMode,
} from '@nami/shared';
import type { FilterStore } from './historyFilters';

const MODES: readonly PeriodMode[] = ['all', 'year', 'month', 'day', 'range'];
const PERIOD_KEYS = ['year', 'month', 'day', 'from', 'to'] as const;

const lastKey = (userId: string): string => `nami.loan-filters.${userId}`;

/** The filters as stored text (every date field that was set, so switching the dates back finds the last pick). */
export function loanFiltersToText(f: LoanFilters): string {
  const p = new URLSearchParams();
  p.set('mode', f.period.mode);
  for (const key of PERIOD_KEYS) {
    const v = f.period[key];
    if (v) p.set(key, v);
  }
  if (f.type) p.set('type', f.type);
  p.set('status', f.status);
  if (f.query) p.set('q', f.query);
  return p.toString();
}

/** The filters from stored text; anything missing or not understood keeps the default (open loans, every date). */
export function loanFiltersFromText(text: string | null, today: string): LoanFilters {
  const base = defaultLoanFilters(today);
  if (text === null) return base;
  const p = new URLSearchParams(text);
  const mode = p.get('mode') as PeriodMode | null;
  const type = p.get('type') as LoanTypeFilter | null;
  const status = p.get('status') as LoanStatusFilter | null;
  const period = { ...base.period };
  if (mode && MODES.includes(mode)) period.mode = mode;
  for (const key of PERIOD_KEYS) {
    const v = p.get(key);
    if (v !== null) period[key] = v;
  }
  return {
    query: p.get('q') ?? '',
    period,
    type: type && LOAN_TYPE_FILTERS.includes(type) ? type : '',
    status: status && LOAN_STATUS_FILTERS.includes(status) ? status : base.status,
  };
}

/** This user's last Loans filters in this browser session, or the default. */
export function rememberedLoanFilters(store: FilterStore, userId: string, today: string): LoanFilters {
  try {
    return loanFiltersFromText(store.getItem(lastKey(userId)), today);
  } catch {
    return defaultLoanFilters(today);
  }
}

export function rememberLoanFilters(store: FilterStore, userId: string, f: LoanFilters): void {
  try {
    store.setItem(lastKey(userId), loanFiltersToText(f));
  } catch {
    // Storage blocked or full: the filters still work, they are just not kept.
  }
}
