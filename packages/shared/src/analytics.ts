// Stage 4 analytics, filters and search as pure functions, shared by the web
// and the phone so both show the same numbers (the web reads totals from the
// API, the phone from its own SQLite; tests check that both agree).
// Every sum is exact or refused: past the safe-integer range a MoneyError
// "Total is too large" is thrown, and the screens say so instead of a wrong sum.
import { isCalendarDate } from './dates';
import { MoneyError, formatMoney } from './money';

/** One named amount in a chart or a list. */
export interface Part {
  key: string;
  label: string;
  minor: number;
}

function add(a: number, b: number): number {
  const t = a + b;
  if (!Number.isSafeInteger(t)) throw new MoneyError('Total is too large');
  return t;
}

/** The exact sum of some amounts (MoneyError past the safe range). */
export function exactSum(values: Iterable<number>): number {
  let t = 0;
  for (const v of values) t = add(t, v);
  return t;
}

/** Largest first; equal amounts by label, so the order never jumps. */
export function ranked(parts: readonly Part[]): Part[] {
  return [...parts].sort((x, y) => y.minor - x.minor || x.label.localeCompare(y.label));
}

/**
 * At most `max` parts: the largest `max - 1` and the rest added up as
 * "Other (n)" (a chart with more slices than that is hard to read).
 */
export function fold(parts: readonly Part[], max = 6): Part[] {
  const sorted = ranked(parts);
  if (sorted.length <= max) return sorted;
  const keep = sorted.slice(0, max - 1);
  const rest = sorted.slice(max - 1);
  return [...keep, { key: 'other', label: `Other (${rest.length})`, minor: exactSum(rest.map((p) => p.minor)) }];
}

/** A part's share of a total, 0..1 (0 when the total is 0). */
export const share = (minor: number, of: number): number => (of > 0 ? Math.max(0, Math.min(1, minor / of)) : 0);

/** "42%" (whole percent; "<1%" for a sliver that is not zero). */
export function percent(minor: number, of: number): string {
  const s = share(minor, of);
  if (s > 0 && s < 0.005) return '<1%';
  return `${Math.round(s * 100)}%`;
}

// ---- Home: where the money is ------------------------------------------------

export interface AllocationWallet {
  id: string;
  name: string;
  balance_minor: number;
  stashed_minor: number;
}

export interface AllocationLoan {
  id: string;
  direction: 'lent' | 'borrowed';
  counterparty_name: string;
  outstanding_minor: number;
}

export interface Allocation {
  /** What you have, largest first: each wallet's free money, "In stashes", "Lent out". */
  parts: Part[];
  assets_minor: number;
  /** What you owe: wallets below zero (credit cards) and money still owed on borrowed loans. */
  debts: Part[];
  debts_minor: number;
  /** assets - debts */
  net_minor: number;
  available_minor: number;
  stashed_minor: number;
  lent_minor: number;
}

/**
 * The Home donut. A wallet below zero is a debt, never a slice. Money in a
 * stash stays in its wallet, so it is counted once: up to the wallet's
 * balance as "In stashes", the rest of the balance as that wallet's free
 * money. A stash on a wallet that is at or below zero adds nothing.
 */
export function allocation(wallets: readonly AllocationWallet[], loans: readonly AllocationLoan[]): Allocation {
  const parts: Part[] = [];
  const debts: Part[] = [];
  let available = 0;
  let stashed = 0;
  for (const w of wallets) {
    if (w.balance_minor < 0) {
      debts.push({ key: `wallet:${w.id}`, label: w.name, minor: -w.balance_minor });
      continue;
    }
    const inStash = Math.max(0, Math.min(w.stashed_minor, w.balance_minor));
    const free = w.balance_minor - inStash;
    stashed = add(stashed, inStash);
    available = add(available, free);
    if (free > 0) parts.push({ key: `wallet:${w.id}`, label: w.name, minor: free });
  }
  let lent = 0;
  for (const l of loans) {
    if (l.outstanding_minor <= 0) continue;
    if (l.direction === 'lent') lent = add(lent, l.outstanding_minor);
    else debts.push({ key: `loan:${l.id}`, label: `Borrowed from ${l.counterparty_name}`, minor: l.outstanding_minor });
  }
  if (stashed > 0) parts.push({ key: 'stashed', label: 'In stashes', minor: stashed });
  if (lent > 0) parts.push({ key: 'lent', label: 'Lent out (owed to you)', minor: lent });
  const assets = exactSum(parts.map((p) => p.minor));
  const owed = exactSum(debts.map((d) => d.minor));
  return {
    parts: ranked(parts),
    assets_minor: assets,
    debts: ranked(debts),
    debts_minor: owed,
    net_minor: add(assets, -owed),
    available_minor: available,
    stashed_minor: stashed,
    lent_minor: lent,
  };
}

// ---- Wallets tab ---------------------------------------------------------------

export interface SplitWallet {
  id: string;
  name: string;
  kind: string;
  balance_minor: number;
}

export interface WalletSplit {
  /** Wallets with money in them, largest first. */
  byWallet: Part[];
  /** The same money per wallet kind (key = the kind). */
  byKind: Part[];
  /** Wallets below zero, as amounts owed. */
  debts: Part[];
  /** Money in wallets (the wallets below zero are not subtracted here). */
  total_minor: number;
}

export function walletSplit(wallets: readonly SplitWallet[]): WalletSplit {
  const byWallet: Part[] = [];
  const debts: Part[] = [];
  const kinds = new Map<string, number>();
  for (const w of wallets) {
    if (w.balance_minor < 0) debts.push({ key: w.id, label: w.name, minor: -w.balance_minor });
    else if (w.balance_minor > 0) {
      byWallet.push({ key: w.id, label: w.name, minor: w.balance_minor });
      kinds.set(w.kind, add(kinds.get(w.kind) ?? 0, w.balance_minor));
    }
  }
  return {
    byWallet: ranked(byWallet),
    byKind: ranked([...kinds.entries()].map(([kind, minor]) => ({ key: kind, label: kind, minor }))),
    debts: ranked(debts),
    total_minor: exactSum(byWallet.map((p) => p.minor)),
  };
}

// ---- Transactions tab and Home: income and expenses -------------------------------

/**
 * Income or expenses of one month and category, added up. The API sends
 * these for the web (GET /api/summary); the phone makes them from its own
 * rows with flowRows(). Transfers move money between your own wallets, so
 * they are neither.
 * Stage 5: kind 'cost' is the costs (fees) of every kind, transfers too, one
 * row per month with category_id null; costs count as spending.
 */
export interface FlowRow {
  month: string; // "2026-12"
  kind: 'income' | 'expense' | 'cost';
  category_id: string | null;
  total_minor: number;
  count: number;
}

export interface FlowTransaction {
  kind: string;
  category_id: string | null;
  amount_minor: number;
  /** Stage 5; missing or null counts as 0. */
  cost_minor?: number | null;
  occurred_on: string;
  deleted_at?: string | null;
}

/** The phone's way to the same rows the API's summary returns (same order). */
export function flowRows(txs: readonly FlowTransaction[], range: { from?: string; to?: string } = {}): FlowRow[] {
  const map = new Map<string, FlowRow>();
  const put = (month: string, kind: FlowRow['kind'], categoryId: string | null, minor: number) => {
    const key = `${month}|${kind}|${categoryId ?? ''}`;
    const row = map.get(key) ?? { month, kind, category_id: categoryId, total_minor: 0, count: 0 };
    row.total_minor = add(row.total_minor, minor);
    row.count += 1;
    map.set(key, row);
  };
  for (const t of txs) {
    if (t.deleted_at) continue;
    if (range.from && t.occurred_on < range.from) continue;
    if (range.to && t.occurred_on > range.to) continue;
    const month = t.occurred_on.slice(0, 7);
    if (t.kind === 'income' || t.kind === 'expense') put(month, t.kind, t.category_id, t.amount_minor);
    if ((t.cost_minor ?? 0) > 0) put(month, 'cost', null, t.cost_minor as number);
  }
  return [...map.values()].sort(
    (a, b) => a.month.localeCompare(b.month) || a.kind.localeCompare(b.kind) || (a.category_id ?? '').localeCompare(b.category_id ?? ''),
  );
}

export interface MonthFlow {
  month: string;
  income_minor: number;
  expense_minor: number;
  /** Stage 5: costs (fees) of the month, all kinds. */
  cost_minor: number;
}

/** Income, expenses and costs for each of the given months (a month with none shows 0). */
export function monthlyFlow(rows: readonly FlowRow[], months: readonly string[]): MonthFlow[] {
  const by = new Map(months.map((m) => [m, { month: m, income_minor: 0, expense_minor: 0, cost_minor: 0 }]));
  for (const r of rows) {
    const m = by.get(r.month);
    if (!m) continue;
    if (r.kind === 'income') m.income_minor = add(m.income_minor, r.total_minor);
    else if (r.kind === 'cost') m.cost_minor = add(m.cost_minor, r.total_minor);
    else m.expense_minor = add(m.expense_minor, r.total_minor);
  }
  return [...by.values()];
}

/** A month's net: income - expenses - costs (MoneyError past the safe range). */
export function monthNet(m: MonthFlow): number {
  return add(add(m.income_minor, -m.expense_minor), -m.cost_minor);
}

/** Income, expenses and costs of all the rows together; spending = expenses + costs. */
export function flowTotals(rows: readonly FlowRow[]): { income_minor: number; expense_minor: number; cost_minor: number; spending_minor: number } {
  const expense = exactSum(rows.filter((r) => r.kind === 'expense').map((r) => r.total_minor));
  const cost = exactSum(rows.filter((r) => r.kind === 'cost').map((r) => r.total_minor));
  return {
    income_minor: exactSum(rows.filter((r) => r.kind === 'income').map((r) => r.total_minor)),
    expense_minor: expense,
    cost_minor: cost,
    spending_minor: add(expense, cost),
  };
}

/** Stage 5: the label of the costs part in the spending charts. */
export const COSTS_LABEL = 'Costs (fees)';

/**
 * The biggest categories of one kind, largest first; "No category" for the
 * rest without one. For 'expense' (spending) the costs of every kind are one
 * more part, "Costs (fees)" (stage 5).
 */
export function topCategories(
  rows: readonly FlowRow[],
  kind: 'income' | 'expense',
  nameOf: (categoryId: string) => string | undefined,
  max = 6,
): Part[] {
  const by = new Map<string, number>();
  let costs = 0;
  for (const r of rows) {
    if (kind === 'expense' && r.kind === 'cost') costs = add(costs, r.total_minor);
    if (r.kind !== kind) continue;
    const key = r.category_id ?? 'none';
    by.set(key, add(by.get(key) ?? 0, r.total_minor));
  }
  const parts: Part[] = [...by.entries()].map(([key, minor]) => ({
    key,
    label: key === 'none' ? 'No category' : (nameOf(key) ?? 'Deleted category'),
    minor,
  }));
  if (costs > 0) parts.push({ key: 'costs', label: COSTS_LABEL, minor: costs });
  return fold(parts, max);
}

/** The `count` months that end with `last` ("2026-12"), oldest first. */
export function lastMonths(last: string, count: number): string[] {
  const [y, m] = last.split('-').map(Number) as [number, number];
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const idx = y * 12 + (m - 1) - i;
    out.push(`${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`);
  }
  return out;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12" -> "Dec" (short) or "December 2026". */
export function monthLabel(month: string, long = false): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const name = MONTHS[m - 1] ?? month;
  return long ? `${name} ${y}` : name.slice(0, 3);
}

// ---- Transactions: date filter -------------------------------------------------

export type PeriodMode = 'all' | 'year' | 'month' | 'day' | 'range';

export interface Period {
  mode: PeriodMode;
  /** "2026" */
  year?: string;
  /** "2026-12" */
  month?: string;
  /** "2026-12-22" */
  day?: string;
  from?: string;
  to?: string;
}

const isDay = (s: string | undefined): s is string => isCalendarDate(s);

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The first and last day a period covers (inclusive, calendar dates), {} for
 * "all", or an error text when the choice is incomplete or wrong. A range
 * may leave one end open.
 */
export function periodRange(p: Period): { ok: true; from?: string; to?: string } | { ok: false; error: string } {
  switch (p.mode) {
    case 'all':
      return { ok: true };
    case 'year': {
      if (!p.year || !/^\d{4}$/.test(p.year)) return { ok: false, error: 'Pick a year' };
      return { ok: true, from: `${p.year}-01-01`, to: `${p.year}-12-31` };
    }
    case 'month': {
      const m = /^(\d{4})-(\d{2})$/.exec(p.month ?? '');
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return { ok: false, error: 'Pick a month' };
      const last = lastDay(Number(m[1]), Number(m[2]));
      return { ok: true, from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` };
    }
    case 'day':
      if (!isDay(p.day)) return { ok: false, error: 'Pick a day' };
      return { ok: true, from: p.day, to: p.day };
    case 'range': {
      const from = p.from || undefined;
      const to = p.to || undefined;
      if (from !== undefined && !isDay(from)) return { ok: false, error: 'The "from" date is not a date' };
      if (to !== undefined && !isDay(to)) return { ok: false, error: 'The "to" date is not a date' };
      if (from && to && from > to) return { ok: false, error: 'The "from" date is after the "to" date' };
      return { ok: true, from, to };
    }
  }
}

/**
 * The month a period's six-month chart ends with: the period's last month
 * (also when it is in the future), or this month when the period has no end.
 */
export function periodEndMonth(p: Period, today: string): string {
  const r = periodRange(p);
  return (r.ok && r.to ? r.to : today).slice(0, 7);
}

// ---- Transactions: search ------------------------------------------------------

export interface SearchNames {
  wallet?: string;
  toWallet?: string;
  category?: string;
}

/**
 * Amounts as people type them: "1250.50", "1,250.50", "1250.5" and "1250" for
 * whole pesos (0 or more; the Loans search uses it too, 2026-12-28).
 */
export function amountTexts(minor: number): string[] {
  const whole = Math.floor(minor / 100);
  const cents = String(minor % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const out = [`${whole}.${cents}`, `${grouped}.${cents}`];
  if (cents === '00') out.push(String(whole), grouped);
  else if (cents.endsWith('0')) out.push(`${whole}.${cents[0]}`, `${grouped}.${cents[0]}`);
  return out;
}

/**
 * A calendar date as people type it: "2026-12-22", "December 22, 2026",
 * "Dec 22, 2026", and with the day zero-padded ("Dec 05, 2026"). Used by the
 * Transactions and the Loans search.
 */
export function dateTexts(date: string): string[] {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const month = MONTHS[m - 1] ?? '';
  return [
    date,
    `${month} ${d}, ${y}`,
    `${month.slice(0, 3)} ${d}, ${y}`,
    // Zero-padded days as people also type them: "Dec 05".
    `${month} ${String(d).padStart(2, '0')}, ${y}`,
    `${month.slice(0, 3)} ${String(d).padStart(2, '0')}, ${y}`,
  ];
}

/** The words of a search: lower case, "₱" dropped, split on spaces (no words = everything matches). */
export function searchWords(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/₱/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

/** What a search looks at in a transaction (cost: stage 5; title and items: SCHEMA_VERSION 4). */
export interface Searchable {
  kind: string;
  amount_minor: number;
  cost_minor?: number | null;
  occurred_on: string;
  note: string | null;
  title?: string | null;
  items?: ReadonlyArray<{ name: string; amount_minor: number }> | null;
}

/** Everything a search looks through for one transaction, in lower case. */
export function searchText(t: Searchable, names: SearchNames = {}): string {
  const kind = t.kind === 'income' ? 'income' : t.kind === 'expense' ? 'expense' : 'transfer';
  return [
    t.title ?? '',
    t.note ?? '',
    // The items: each one's name, and its amount in the same formats as the amount's.
    ...(t.items ?? []).flatMap((i) => [i.name, ...amountTexts(i.amount_minor)]),
    names.category ?? '',
    names.wallet ?? '',
    names.toWallet ?? '',
    kind,
    ...dateTexts(t.occurred_on),
    ...amountTexts(t.amount_minor),
    // Stage 5: a cost is found by its amount, or by the words "cost" and "fee".
    ...((t.cost_minor ?? 0) > 0 ? ['cost fee', ...amountTexts(t.cost_minor as number)] : []),
  ]
    .join('\n')
    .toLowerCase();
}

/**
 * Whether a transaction matches what was typed: every word must appear in its
 * title, note, item names, category, wallet(s), type, date ("2026-12-22",
 * "December 22, 2026", "Dec"), amount ("1,250.50", "1250.5", "₱250"), an
 * item's amount (the same formats) or cost ("15.00", or the words "cost" and
 * "fee" for any transaction with a cost). Empty text matches all.
 */
export function matchesSearch(
  t: Searchable,
  query: string,
  names: SearchNames = {},
): boolean {
  const words = searchWords(query);
  if (!words.length) return true;
  const hay = searchText(t, names);
  return words.every((w) => hay.includes(w));
}

// ---- Stashes and loans ---------------------------------------------------------

/** Stashes with money in them, largest first. */
export function stashSplit(stashes: ReadonlyArray<{ id: string; name: string; saved_minor: number }>): { parts: Part[]; total_minor: number } {
  const parts = stashes.filter((s) => s.saved_minor > 0).map((s) => ({ key: s.id, label: s.name, minor: s.saved_minor }));
  return { parts: ranked(parts), total_minor: exactSum(parts.map((p) => p.minor)) };
}

/**
 * Stage 5: what a stash holds in each wallet (allocations - withdrawals),
 * from its live movements; wallets at 0 are left out.
 */
export function stashByWallet(movements: ReadonlyArray<{ wallet_id: string; kind: string; amount_minor: number; deleted_at?: string | null }>): Array<{ wallet_id: string; saved_minor: number }> {
  const by = new Map<string, number>();
  for (const m of movements) {
    if (m.deleted_at) continue;
    by.set(m.wallet_id, add(by.get(m.wallet_id) ?? 0, m.kind === 'allocate' ? m.amount_minor : -m.amount_minor));
  }
  return [...by.entries()].filter(([, v]) => v !== 0).map(([wallet_id, saved_minor]) => ({ wallet_id, saved_minor }));
}

/**
 * Stage 5: the question before a stash is deleted with its movements. When it
 * still holds money, it names the amount that goes back to each wallet's
 * available balance (the wallets' balances do not change: a stash only sets
 * money aside inside a wallet). Taking out more than a wallet's share is only
 * a warning, so a share can be below 0: that wallet's available balance then
 * goes down by it, and the total counts every wallet (garp-stage5 M2).
 */
export function stashDeleteText(
  stash: { name: string },
  movementCount: number,
  byWallet: ReadonlyArray<{ wallet_id: string; saved_minor: number }>,
  walletName: (id: string) => string | undefined,
): string {
  const moves = movementCount === 0 ? '' : ` and its ${movementCount} ${movementCount === 1 ? 'movement' : 'movements'}`;
  const head = `Delete the stash "${stash.name}"${moves}?`;
  // Largest first, so the question reads the same on the web and the phone.
  const bySize = (a: { wallet_id: string; saved_minor: number }, b: { wallet_id: string; saved_minor: number }) =>
    Math.abs(b.saved_minor) - Math.abs(a.saved_minor) || a.wallet_id.localeCompare(b.wallet_id);
  const held = byWallet.filter((b) => b.saved_minor > 0).sort(bySize);
  const short = byWallet.filter((b) => b.saved_minor < 0).sort(bySize);
  if (!held.length && !short.length) return `${head} It holds no money.`;
  const name = (id: string) => walletName(id) ?? 'a wallet not on this device';
  const total = exactSum(byWallet.map((b) => b.saved_minor));
  if (!short.length) {
    const parts = held.map((b) => `${formatMoney(b.saved_minor)} to ${name(b.wallet_id)}`);
    return `${head} It still holds ${formatMoney(total)}, which goes back to each wallet's available balance: ${parts.join(', ')}.`;
  }
  const parts = [
    ...held.map((b) => `${formatMoney(b.saved_minor)} more in ${name(b.wallet_id)}`),
    ...short.map((b) => `${formatMoney(-b.saved_minor)} less in ${name(b.wallet_id)}`),
  ];
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return (
    `${head} It holds ${formatMoney(total)} in all. Deleting it changes what is available in each wallet (the balances stay): ${list}. ` +
    `Less means more was taken out of the stash into that wallet than was set aside from it.`
  );
}

export interface LoanFigures {
  direction: 'lent' | 'borrowed';
  principal_minor: number;
  outstanding_minor: number;
  /** charges (interest, fees) added so far */
  charged_minor: number;
  /** payments and write-offs so far */
  settled_minor: number;
}

export interface LoanSide {
  open_count: number;
  settled_count: number;
  /** still owed (open loans) */
  owed_minor: number;
  /** paid or written off */
  settled_minor: number;
  /** principal + charges = owed + settled (an overpaid loan counts as 0 owed) */
  total_minor: number;
}

/** Money lent and borrowed: how much is still owed and how much is settled, per side. */
export function loanSplit(loans: readonly LoanFigures[]): { lent: LoanSide; borrowed: LoanSide } {
  const side = (): LoanSide => ({ open_count: 0, settled_count: 0, owed_minor: 0, settled_minor: 0, total_minor: 0 });
  const out = { lent: side(), borrowed: side() };
  for (const l of loans) {
    const s = out[l.direction];
    const owed = Math.max(0, l.outstanding_minor);
    if (owed > 0) s.open_count += 1;
    else s.settled_count += 1;
    s.owed_minor = add(s.owed_minor, owed);
    s.settled_minor = add(s.settled_minor, l.settled_minor);
    s.total_minor = add(s.owed_minor, s.settled_minor);
  }
  return out;
}
