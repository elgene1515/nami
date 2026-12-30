// The Transactions filters (search, dates, wallet, type) in the page address
// (2026-12-26), so "View all transactions" opens the All transactions page
// with the same choice, and "Back to Transactions" brings the choice back:
// #/transactions/all?mode=month&month=2026-12&wallet=<id>&type=cost&q=gcash
// The filters and their start live in the shared code since 2026-12-29
// (packages/shared/src/filters.ts), so the phone has the same ones.
import { defaultTransactionFilters, type Period, type PeriodMode, type TransactionFilters, type TransactionTypeFilter } from '@nami/shared';

/** The type filter: a kind, or (stage 5) every entry with a cost. */
export type TypeFilter = TransactionTypeFilter;

export type HistoryFilters = TransactionFilters;

const MODES: readonly PeriodMode[] = ['all', 'year', 'month', 'day', 'range'];
const TYPES: readonly TypeFilter[] = ['expense', 'income', 'transfer', 'cost'];
/** A wallet id as the API takes it (a lowercase UUID); anything else from an address means all wallets. */
const WALLET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** This month, every wallet and type, no search (the Transactions tab's start; defaultTransactionFilters). */
export function defaultFilters(today: string): HistoryFilters {
  return defaultTransactionFilters(today);
}

/** The filters from a page address; anything missing or not understood keeps the default. */
export function filtersFromParams(params: URLSearchParams, today: string): HistoryFilters {
  const base = defaultFilters(today);
  const mode = params.get('mode') as PeriodMode | null;
  const type = params.get('type') as TypeFilter | null;
  const period: Period = { ...base.period };
  if (mode && MODES.includes(mode)) period.mode = mode;
  for (const key of ['year', 'month', 'day', 'from', 'to'] as const) {
    const v = params.get(key);
    if (v !== null) period[key] = v;
  }
  return {
    walletId: WALLET_ID.test(params.get('wallet') ?? '') ? params.get('wallet')! : '',
    kind: type && TYPES.includes(type) ? type : '',
    period,
    query: params.get('q') ?? '',
  };
}

/** The filters as a page address query (only what the chosen dates need). */
export function filtersToParams(f: HistoryFilters): URLSearchParams {
  const p = new URLSearchParams();
  p.set('mode', f.period.mode);
  if (f.period.mode === 'year' && f.period.year) p.set('year', f.period.year);
  if (f.period.mode === 'month' && f.period.month) p.set('month', f.period.month);
  if (f.period.mode === 'day' && f.period.day) p.set('day', f.period.day);
  if (f.period.mode === 'range') {
    if (f.period.from) p.set('from', f.period.from);
    if (f.period.to) p.set('to', f.period.to);
  }
  if (f.walletId) p.set('wallet', f.walletId);
  if (f.kind) p.set('type', f.kind);
  if (f.query.trim()) p.set('q', f.query);
  return p;
}

/** The All transactions page with these filters. */
export const allTransactionsHref = (f: HistoryFilters): string => `#/transactions/all?${filtersToParams(f).toString()}`;
/** Back to the Transactions tab with these filters. */
export const transactionsHref = (f: HistoryFilters): string => `#/transactions?${filtersToParams(f).toString()}`;

/**
 * The filters in the browser's own history entry (history.state, code
 * review): each Back, Forward or reload brings back exactly what was chosen
 * on that entry. Per signed-in user: another user's filters are never used.
 */
export function filtersInEntry(state: unknown, userId: string): URLSearchParams | null {
  const saved = (state as { namiFilters?: { userId?: unknown; params?: unknown } } | null)?.namiFilters;
  if (!saved || saved.userId !== userId || typeof saved.params !== 'string') return null;
  return new URLSearchParams(saved.params);
}

/** The history entry's state with these filters added (anything else in it kept). */
export function entryWithFilters(state: unknown, userId: string, f: HistoryFilters): Record<string, unknown> {
  const base = state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
  return { ...base, namiFilters: { userId, params: filtersToParams(f).toString() } };
}

/** A plain left click that really follows the link here (not a new tab or window). */
export function plainClick(e: { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
}

/** Where the last filters are kept for this browser session (sessionStorage, or memory when it is blocked). */
export interface FilterStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const lastKey = (userId: string): string => `nami.history-filters.${userId}`;

/**
 * The filters and search last used in this browser session by this user
 * (option A, the user's choice 2026-12-26): opening Transactions from the
 * menu or the tab brings them back. sessionStorage: they clear when the
 * browser tab closes, and another user has their own.
 */
export function lastFilters(store: FilterStore, userId: string): URLSearchParams | null {
  try {
    const saved = store.getItem(lastKey(userId));
    return saved === null ? null : new URLSearchParams(saved);
  } catch {
    return null;
  }
}

export function rememberLast(store: FilterStore, userId: string, f: HistoryFilters): void {
  try {
    store.setItem(lastKey(userId), filtersToParams(f).toString());
  } catch {
    // Storage blocked or full: the filters still work, they are just not kept.
  }
}

/** This browser session's store, or one in memory when the browser blocks it. */
export function sessionFilterStore(): FilterStore {
  try {
    const probe = 'nami.probe';
    window.sessionStorage.setItem(probe, '1');
    window.sessionStorage.removeItem(probe);
    return window.sessionStorage;
  } catch {
    const data = new Map<string, string>();
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  }
}

const FILTER_KEYS = ['mode', 'year', 'month', 'day', 'from', 'to', 'wallet', 'type', 'q'] as const;

/** Whether an address names any filter (a wallet link, "View all", "Back to Transactions"), or none (the menu or tab link). */
export function namesFilters(params: URLSearchParams): boolean {
  return FILTER_KEYS.some((k) => params.has(k));
}

/**
 * The filters a Transactions page opens with:
 * 1. Back, Forward or a reload: the history entry's own filters;
 * 2. a link that names filters: what it names;
 * 3. the menu or tab link (no filter in the address): the last filters of
 *    this browser session for this user (option A), else this month.
 */
export function startFilters(o: { state: unknown; params: URLSearchParams; store: FilterStore; userId: string; today: string }): HistoryFilters {
  const fromEntry = filtersInEntry(o.state, o.userId);
  if (fromEntry) return filtersFromParams(fromEntry, o.today);
  if (namesFilters(o.params)) return filtersFromParams(o.params, o.today);
  return filtersFromParams(lastFilters(o.store, o.userId) ?? o.params, o.today);
}

/** How long after the last change the filters go into the history entry (browsers limit history writes). */
export const ENTRY_WRITE_MS = 300;

/** Timers, so the tests can drive them. */
export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Runs `write` with the latest value `delayMs` after the last push
 * (garp-history-by-day M3: Firefox and Safari throw past about 100 to 200
 * history writes in a few seconds, and typing a search would get there).
 * flush() writes now (before leaving or a reload); cancel() drops it. A
 * failing write is swallowed: the filters keep working, only Back would
 * miss the newest change.
 */
export function debounced<T>(write: (value: T) => void, delayMs: number = ENTRY_WRITE_MS, timers: Timers = realTimers) {
  let pending: { value: T } | null = null;
  let handle: unknown = null;
  const flush = (): void => {
    if (handle !== null) timers.clear(handle);
    handle = null;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    try {
      write(value);
    } catch {
      // The browser refused (too many history writes): nothing to break.
    }
  };
  return {
    push(value: T): void {
      pending = { value };
      if (handle !== null) timers.clear(handle);
      handle = timers.set(flush, delayMs);
    },
    flush,
    cancel(): void {
      if (handle !== null) timers.clear(handle);
      handle = null;
      pending = null;
    },
  };
}

/** A history write that never breaks the page (the browser may refuse when there were too many). */
export function safeReplaceState(state: unknown, href: string): void {
  try {
    window.history.replaceState(state, '', href);
  } catch {
    // Refused: the page keeps working; only Back would miss this address.
  }
}
