// History by day (2026-12-26), the same on the web and the phone: the
// transactions grouped by their day, each day with a header ("Today",
// "Yesterday", "Wed, Dec 24"), its number of entries and its net, folding
// open and shut. The Transactions tab shows the latest HISTORY_LATEST
// entries and "View all transactions (N)"; the All transactions page shows
// every match.
//
// The day key is the entry's own calendar date (occurred_on, "2026-12-24"),
// never a timestamp, so no time zone can move an entry to another day. Only
// "today" comes from the device's clock (todayLocal).
import { exactSum } from './analytics';
import { costCounts } from './filters';
import { formatMoney } from './money';

/** Entries on the Transactions tab; more than this shows "View all transactions (N)". */
export const HISTORY_LATEST = 20;
/** The most recent days with entries open at first; older days start folded. */
export const DAYS_OPEN_BY_DEFAULT = 3;

/** "View all transactions (N)" shows only when more match than the tab lists (not at exactly HISTORY_LATEST). */
export function showsViewAll(total: number): boolean {
  return total > HISTORY_LATEST;
}

/**
 * An expense's or an income's line in the transaction lists (2026-12-28), the
 * same on the web and the phone. The top line is its title; without one, its
 * category; without either, "Expense" or "Income". The small line holds the
 * wallet, the category (unless it is already the top line), "N items", the
 * cost and the note, in that order, leaving out the empty ones. Transfers
 * keep the line each list had for them.
 */
export function entryLine(
  t: { kind: string; title?: string | null; items?: ReadonlyArray<unknown> | null; cost_minor?: number | null; note?: string | null },
  names: { wallet?: string; category?: string },
): { title: string; details: string[] } {
  const n = t.items?.length ?? 0;
  const cost = t.cost_minor ?? 0;
  return {
    title: t.title || names.category || (t.kind === 'income' ? 'Income' : 'Expense'),
    details: [
      names.wallet ?? '',
      t.title ? (names.category ?? '') : '',
      n ? `${n} ${n === 1 ? 'item' : 'items'}` : '',
      cost > 0 ? `cost ${formatMoney(cost)}` : '',
      t.note ?? '',
    ].filter(Boolean),
  };
}

/**
 * Item rows in words, for Sync issues: "fare ₱25.00, food ₱150.00". No rows
 * (null, missing or an empty list) reads "(empty)", like any empty value
 * there; anything else that is not a list of rows is shown as text.
 */
export function itemsText(value: unknown): string {
  if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) return '(empty)';
  if (!Array.isArray(value)) return String(value);
  return value
    .map((i: { name?: unknown; amount_minor?: unknown }) =>
      typeof i?.amount_minor === 'number' ? `${String(i.name ?? '')} ${formatMoney(i.amount_minor)}` : String(i?.name ?? ''),
    )
    .join(', ');
}

/** What a day header needs from an entry. */
export interface DayEntry {
  /** the entry's id (a day split by a page is found by ids, never by object identity: garp N2) */
  id: string;
  occurred_on: string;
  kind: string;
  wallet_id: string;
  amount_minor: number;
  cost_minor: number;
}

/** A calendar date `n` days later (or earlier), counted on the calendar, not the clock. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "Today", "Yesterday", else "Wed, Dec 24", with ", 2025" when the year is not this year's. */
export function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const text = `${weekday}, ${MONTHS[m - 1]} ${d}`;
  return date.slice(0, 4) === today.slice(0, 4) ? text : `${text}, ${y}`;
}

/**
 * A day's net: income in, spending out, costs out (as everywhere else);
 * transfers move money between your own wallets, so they count as 0 apart
 * from their cost. With a wallet picked, only the costs that wallet paid count
 * (a transfer's cost is paid by the wallet it leaves; as the History totals).
 * null when the sum is too large to show exactly.
 */
export function dayNet(rows: readonly DayEntry[], walletId?: string): number | null {
  try {
    return exactSum(
      rows.map((t) => {
        const amount = t.kind === 'income' ? t.amount_minor : t.kind === 'expense' ? -t.amount_minor : 0;
        const cost = costCounts(t, walletId ?? '') ? t.cost_minor : 0;
        return amount - cost;
      }),
    );
  } catch {
    return null;
  }
}

export interface DayGroup<T> {
  /** the day key, "2026-12-24" */
  date: string;
  label: string;
  /** the entries of this day shown here (all of them, or the part on this page) */
  rows: T[];
  /** every entry of this day among the matches, and their net (the header's numbers) */
  count: number;
  net: number | null;
  /** the day started on an earlier page (its first entries are not shown here) */
  continued: boolean;
}

/**
 * The shown entries grouped by day, newest first (the lists come sorted by
 * date, newest first, so a day's entries sit together). The header's number
 * and net cover the whole day among `all` matches, also when the list shows
 * only part of it (the latest 20, or a page): a day split by a page keeps
 * its true totals on both pages, and the later page marks it "continued".
 */
export function dayGroups<T extends DayEntry>(all: readonly T[], shown: readonly T[], today: string, walletId?: string): DayGroup<T>[] {
  const byDay = new Map<string, T[]>();
  for (const t of all) {
    const rows = byDay.get(t.occurred_on);
    if (rows) rows.push(t);
    else byDay.set(t.occurred_on, [t]);
  }
  const out: DayGroup<T>[] = [];
  for (const t of shown) {
    const last = out[out.length - 1];
    if (last && last.date === t.occurred_on) {
      last.rows.push(t);
      continue;
    }
    const day = byDay.get(t.occurred_on);
    out.push({
      date: t.occurred_on,
      label: dayLabel(t.occurred_on, today),
      rows: [t],
      count: day ? day.length : 1,
      net: dayNet(day ?? [t], walletId),
      // By id: a screen may pass copies of the rows (garp N2).
      continued: day ? day[0]!.id !== t.id : false,
    });
  }
  return out;
}

/** The `n` most recent days that have entries (the days open at first). */
export function recentDays(all: readonly { occurred_on: string }[], n: number = DAYS_OPEN_BY_DEFAULT): Set<string> {
  const days = new Set<string>();
  for (const t of all) {
    if (days.size >= n) break;
    days.add(t.occurred_on);
  }
  return days;
}

/**
 * Which days the user folded or opened, while the app runs (not saved: a
 * reload or a new start goes back to the default, the most recent days
 * open). Shared by the Transactions tab and the All transactions page, so a
 * day stays the way the user left it on both. Screens re-draw through
 * subscribe and version (React's useSyncExternalStore).
 */
export class DayFolds {
  private readonly choices = new Map<string, boolean>();
  private readonly listeners = new Set<() => void>();
  private count = 0;

  isOpen(date: string, openByDefault: boolean): boolean {
    return this.choices.get(date) ?? openByDefault;
  }

  toggle(date: string, openByDefault: boolean): void {
    this.choices.set(date, !this.isOpen(date, openByDefault));
    this.count++;
    for (const l of this.listeners) l();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly version = (): number => this.count;
}

/** How many entries show after one more "load as you scroll" step (the phone's All transactions): never past the total. */
export function loadMore(shown: number, total: number, step: number): number {
  return Math.min(total, shown + step);
}

/** "1 transaction", "5 transactions", and "3 of 5 transactions" when only part of the day is shown here. */
export function dayCountText(shown: number, count: number): string {
  const noun = count === 1 ? 'transaction' : 'transactions';
  return shown < count ? `${shown} of ${count} ${noun}` : `${count} ${noun}`;
}
