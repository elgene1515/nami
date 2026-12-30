// Stage 5: spending limits as pure functions, shared by the web, the phone and
// the API (GET /api/spending-limits sums with SQL over the same window; a test
// checks that both agree).
//
// Spending counted in a limit's window = the amounts of expenses plus the
// costs (fees) of every kind (expense, income, transfer). With a category set,
// only the transactions in that category count (an expense category, so its
// expenses and their costs). Weeks run Monday to Sunday.
import type { SPENDING_PERIODS } from './entities';
import { MoneyError } from './money';

export type SpendingPeriod = (typeof SPENDING_PERIODS)[number];

/** Said in the limit form, on the limit cards and in the README. */
export const WEEK_START_TEXT = 'Weeks run Monday to Sunday.';

/** On the limits card inside Transactions' Charts (2026-12-28), under the filters it does not follow. Home's card does not say it. */
export const LIMITS_OWN_WINDOW_TEXT = 'Each limit counts its own day, week, month, year or dates, not the filters above.';

export const PERIOD_LABEL: Record<SpendingPeriod, string> = {
  day: 'Per day',
  week: 'Per week',
  month: 'Per month',
  year: 'Per year',
  range: 'Date range',
};

/** At this share of the limit the bar turns amber; above the limit it turns red. */
export const NEAR_LIMIT_PERCENT = 80;

export interface LimitShape {
  period: SpendingPeriod;
  starts_on: string | null;
  ends_on: string | null;
}

export interface LimitTransaction {
  kind: string;
  category_id: string | null;
  amount_minor: number;
  cost_minor?: number | null;
  occurred_on: string;
  deleted_at?: string | null;
}

function add(a: number, b: number): number {
  const t = a + b;
  if (!Number.isSafeInteger(t)) throw new MoneyError('Total is too large');
  return t;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A calendar date; a week running past the ends of the calendar stops at them (self-review: never "99-12-27" or "10000-01-02"). */
const iso = (d: Date) => {
  const y = d.getUTCFullYear();
  if (y > 9999) return '9999-12-31';
  if (y < 1) return '0001-01-01';
  return `${String(y).padStart(4, '0')}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** The first and last day (inclusive) a limit counts, for the given today. */
export function limitWindow(limit: LimitShape, today: string): { from: string; to: string } {
  switch (limit.period) {
    case 'day':
      return { from: today, to: today };
    case 'week': {
      const d = utc(today);
      const back = (d.getUTCDay() + 6) % 7; // Monday = 0 ... Sunday = 6
      const from = new Date(d.getTime() - back * 86_400_000);
      const to = new Date(from.getTime() + 6 * 86_400_000);
      return { from: iso(from), to: iso(to) };
    }
    case 'month': {
      const [y, m] = today.split('-').map(Number) as [number, number];
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      return { from: `${today.slice(0, 7)}-01`, to: `${today.slice(0, 7)}-${pad(last)}` };
    }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    case 'range':
      return { from: limit.starts_on ?? today, to: limit.ends_on ?? today };
  }
}

/** Spending counted for one limit in its window (MoneyError past the safe range). */
export function limitSpent(
  limit: { category_id: string | null },
  window: { from: string; to: string },
  txs: readonly LimitTransaction[],
): number {
  let spent = 0;
  for (const t of txs) {
    if (t.deleted_at) continue;
    if (t.occurred_on < window.from || t.occurred_on > window.to) continue;
    if (limit.category_id !== null && t.category_id !== limit.category_id) continue;
    if (t.kind === 'expense') spent = add(spent, t.amount_minor);
    spent = add(spent, t.cost_minor ?? 0);
  }
  return spent;
}

export type LimitLevel = 'ok' | 'near' | 'over';

/** Whole percent of the limit used, rounded down (so the bar turns amber exactly when the text says 80%). */
export function limitPercent(spent: number, amount: number): number {
  if (amount <= 0) return 0;
  return Math.floor((Math.max(0, spent) * 100) / amount);
}

/** Normal below 80%, amber from 80% up to the limit, red above it. */
export function limitLevel(spent: number, amount: number): LimitLevel {
  if (spent > amount) return 'over';
  return limitPercent(spent, amount) >= NEAR_LIMIT_PERCENT ? 'near' : 'ok';
}

export interface LimitRowLike extends LimitShape {
  id: string;
  name: string | null;
  amount_minor: number;
  category_id: string | null;
}

export interface LimitProgress<L extends LimitRowLike = LimitRowLike> {
  limit: L;
  from: string;
  to: string;
  spent_minor: number;
  percent: number;
  level: LimitLevel;
  /** "Starts ..." or "Ended ..." for a date range outside today; null otherwise. */
  when: 'upcoming' | 'ended' | null;
}

/** One limit's progress from its spent amount (the web gets spent from the API). */
export function limitProgress<L extends LimitRowLike>(limit: L, window: { from: string; to: string }, spent: number, today: string): LimitProgress<L> {
  const when = limit.period === 'range' ? (today < window.from ? 'upcoming' : today > window.to ? 'ended' : null) : null;
  return {
    limit,
    from: window.from,
    to: window.to,
    spent_minor: spent,
    percent: limitPercent(spent, limit.amount_minor),
    level: limitLevel(spent, limit.amount_minor),
    when,
  };
}

/** Every limit's progress from the transactions (the phone). */
export function limitsProgress<L extends LimitRowLike>(limits: readonly L[], txs: readonly LimitTransaction[], today: string): Array<LimitProgress<L>> {
  return limits.map((l) => {
    const w = limitWindow(l, today);
    return limitProgress(l, w, limitSpent(l, w, txs), today);
  });
}

/**
 * The limit's title: its name, else the category ("Food"), else "All
 * spending". `categoryName` gives undefined for a category this device does
 * not have (shown as "Deleted category").
 */
export function limitTitle(limit: { name: string | null; category_id: string | null }, categoryName: (id: string) => string | undefined): string {
  if (limit.name && limit.name.trim()) return limit.name.trim();
  if (limit.category_id) return categoryName(limit.category_id) ?? 'Deleted category';
  return 'All spending';
}

/**
 * The line under a limit's title: its category when the title is a name,
 * then the window ("This week (Dec 21, 2026 to Dec 27, 2026)"). `day` formats
 * a calendar date the way the app shows dates.
 */
export function limitDetail(
  p: Pick<LimitProgress, 'limit' | 'from' | 'to' | 'when'>,
  categoryName: (id: string) => string | undefined,
  day: (date: string) => string,
): string {
  const parts: string[] = [];
  if (p.limit.name && p.limit.name.trim() && p.limit.category_id) parts.push(categoryName(p.limit.category_id) ?? 'Deleted category');
  else if (p.limit.name && p.limit.name.trim()) parts.push('All spending');
  switch (p.limit.period) {
    case 'day':
      parts.push('Today');
      break;
    case 'week':
      parts.push(`This week (${day(p.from)} to ${day(p.to)})`);
      break;
    case 'month':
      parts.push('This month');
      break;
    case 'year':
      parts.push('This year');
      break;
    case 'range':
      parts.push(`${day(p.from)} to ${day(p.to)}${p.when === 'upcoming' ? ', not started yet' : p.when === 'ended' ? ', ended' : ''}`);
      break;
  }
  return parts.join(' · ');
}
