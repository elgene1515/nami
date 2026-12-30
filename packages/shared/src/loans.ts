// The Loans list (2026-12-28): the search, the filters and the grouping by
// person, as pure functions shared by the web and the phone, so both list the
// same loans. They work on the loans the screens already load (the web's from
// the API, the phone's from its own SQLite): no new data, nothing stored.
//
// A person is a name on one side, lent or borrowed. Spaces around the name are
// trimmed, spaces inside it count as one, and case is ignored: "Ana" and
// "ana " are one person, "Ana" and "Ana S." are two.
//
// Archived loans never count toward what is owed (the user's decision,
// 2026-12-28), whatever the Status filter: not in a person's "still owe", a
// person's row, the Lent and Borrowed totals, the tiles or the charts. They
// stay listed (a person's page; the Archived and All statuses).
import { amountTexts, dateTexts, exactSum, periodRange, searchWords, type Period } from './analytics';

/** What the Loans list needs from a loan (the web's Loan and the phone's stored row both give it). */
export interface LoanItem {
  id: string;
  direction: 'lent' | 'borrowed';
  counterparty_name: string;
  principal_minor: number;
  /** principal + charges - payments - write-offs; 0 or less once settled */
  outstanding_minor: number;
  started_on: string;
  due_on: string | null;
  terms_note: string | null;
  archived_at: string | null;
  created_at: string;
}

/**
 * Where a loan stands. Archived first (archived_at set); then settled (nothing
 * owed); overdue = still owed and the due date is before today; else open.
 */
export type LoanStatus = 'open' | 'overdue' | 'settled' | 'archived';
/** The Status filter: "open" includes the overdue loans; "all" shows every loan. */
export type LoanStatusFilter = LoanStatus | 'all';
/** The Type filter: '' = both sides. */
export type LoanTypeFilter = '' | 'lent' | 'borrowed';

export const LOAN_STATUS_FILTERS: readonly LoanStatusFilter[] = ['open', 'overdue', 'settled', 'archived', 'all'];
export const LOAN_TYPE_FILTERS: readonly LoanTypeFilter[] = ['', 'lent', 'borrowed'];

/** A loan's status as its badge says it on a person's page (an open loan shows no badge). */
export const LOAN_STATUS_LABEL: Record<LoanStatus, string> = {
  open: 'Open',
  overdue: 'Overdue',
  settled: 'Settled',
  archived: 'Archived, not counted',
};

export interface LoanFilters {
  query: string;
  /** on the loan's start date (started_on) */
  period: Period;
  type: LoanTypeFilter;
  status: LoanStatusFilter;
}

/**
 * The Loans list at first: every start date, both sides, open loans only (the
 * overdue ones too), no search. A year, month or day picked later starts on
 * today's.
 */
export function defaultLoanFilters(today: string): LoanFilters {
  return {
    query: '',
    period: { mode: 'all', year: today.slice(0, 4), month: today.slice(0, 7), day: today, from: '', to: '' },
    type: '',
    status: 'open',
  };
}

/** What is still owed on a loan: an overpaid loan counts as 0. */
export const owedOn = (l: Pick<LoanItem, 'outstanding_minor'>): number => Math.max(0, l.outstanding_minor);

/** Whether a loan counts toward what is owed: an archived loan never does. */
export const countsTowardOwed = (l: Pick<LoanItem, 'archived_at'>): boolean => !l.archived_at;

/** The loans that count toward what is owed (archived ones left out), in the same order: the tiles and the charts take these. */
export function countedLoans<T extends Pick<LoanItem, 'archived_at'>>(loans: readonly T[]): T[] {
  return loans.filter(countsTowardOwed);
}

/** Some loans and all of them archived: the list shows "Archived" there instead of an amount (a 0 would read as settled). */
export function allArchived(loans: ReadonlyArray<Pick<LoanItem, 'archived_at'>>): boolean {
  return loans.length > 0 && !loans.some(countsTowardOwed);
}

/** Where a loan stands on `today` (the device's own date, todayLocal). */
export function loanStatus(l: Pick<LoanItem, 'outstanding_minor' | 'due_on' | 'archived_at'>, today: string): LoanStatus {
  if (l.archived_at) return 'archived';
  if (l.outstanding_minor <= 0) return 'settled';
  if (l.due_on && l.due_on < today) return 'overdue';
  return 'open';
}

export function matchesLoanStatus(l: Pick<LoanItem, 'outstanding_minor' | 'due_on' | 'archived_at'>, status: LoanStatusFilter, today: string): boolean {
  if (status === 'all') return true;
  const s = loanStatus(l, today);
  return status === 'open' ? s === 'open' || s === 'overdue' : s === status;
}

/**
 * Everything the search looks through for one loan, in lower case: the
 * person's name, the terms, the principal and what is still owed (in every
 * form amountTexts gives), and the start and due dates (dateTexts).
 */
export function loanSearchText(l: Pick<LoanItem, 'counterparty_name' | 'terms_note' | 'principal_minor' | 'outstanding_minor' | 'started_on' | 'due_on'>): string {
  const owed = owedOn(l);
  return [
    l.counterparty_name,
    l.terms_note ?? '',
    ...amountTexts(l.principal_minor),
    // A settled loan owes nothing, so it is found by its principal only.
    ...(owed > 0 ? amountTexts(owed) : []),
    ...dateTexts(l.started_on),
    ...(l.due_on ? dateTexts(l.due_on) : []),
  ]
    .join('\n')
    .toLowerCase();
}

/**
 * Whether a loan matches what was typed: every word must appear in its name,
 * terms, an amount ("1,250.50", "1250.5", "₱250") or a date ("2026-12-20",
 * "December 20, 2026", "Dec"). The words are read as in the Transactions
 * search (searchWords: lower case, "₱" dropped, split on spaces); the side
 * (lent or borrowed) is the Type filter's, not a search word. Empty text
 * matches every loan.
 */
export function matchesLoanSearch(l: Parameters<typeof loanSearchText>[0], query: string): boolean {
  const words = searchWords(query);
  if (!words.length) return true;
  const hay = loanSearchText(l);
  return words.every((w) => hay.includes(w));
}

/**
 * The loans the list shows: the search, the start date, the type and the
 * status must all match. Incomplete or wrong dates match nothing (the screens
 * show periodRange's error, as Transactions does). The order is kept.
 */
export function filterLoans<T extends LoanItem>(loans: readonly T[], f: LoanFilters, today: string): T[] {
  const range = periodRange(f.period);
  if (!range.ok) return [];
  const { from, to } = range;
  return loans.filter(
    (l) =>
      (!f.type || l.direction === f.type) &&
      (!from || l.started_on >= from) &&
      (!to || l.started_on <= to) &&
      matchesLoanStatus(l, f.status, today) &&
      matchesLoanSearch(l, f.query),
  );
}

/**
 * What is still owed on some loans: archived loans left out, an overpaid loan
 * counts as 0; null when the sum is too large to show exactly.
 */
export function loansOwed(loans: ReadonlyArray<Pick<LoanItem, 'outstanding_minor' | 'archived_at'>>): number | null {
  try {
    return exactSum(countedLoans(loans).map(owedOn));
  } catch {
    return null;
  }
}

/** A person: the side and the name, spaces trimmed and collapsed, case ignored. */
export function personKey(direction: LoanItem['direction'], name: string): string {
  return `${direction}|${name.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

const desc = (a: string, b: string): number => (a < b ? 1 : a > b ? -1 : 0);

/** Newest first: by start date, then the time it was added, then id (the API's order for the loan list). */
export function newestFirst(a: LoanItem, b: LoanItem): number {
  return desc(a.started_on, b.started_on) || desc(a.created_at, b.created_at) || desc(a.id, b.id);
}

export interface LoanPerson<T extends LoanItem = LoanItem> {
  key: string;
  direction: LoanItem['direction'];
  /** as written on their newest loan */
  name: string;
  /** their loans among the ones given, newest first */
  loans: T[];
  /** still owed on those loans, archived ones left out (an overpaid loan counts as 0); null when too large to show exactly */
  owed_minor: number | null;
  /** every one of those loans is archived: the row shows "Archived", not an amount */
  archived: boolean;
  /** not all archived, and nothing is owed on the ones that are not: the row shows "Settled" */
  settled: boolean;
}

/**
 * One row per person: their loans among `loans` (the matches), how many, and
 * the sum still owed on them (archived loans left out). The person with the
 * newest loan comes first. The name shown is the one on their newest loan in
 * `named` (every loan, so a person's name is the same whatever the filters;
 * by default `loans`).
 */
export function loanPeople<T extends LoanItem>(loans: readonly T[], named: readonly LoanItem[] = loans): LoanPerson<T>[] {
  const names = new Map<string, string>();
  for (const l of [...named].sort(newestFirst)) {
    const key = personKey(l.direction, l.counterparty_name);
    if (!names.has(key)) names.set(key, l.counterparty_name);
  }
  const byKey = new Map<string, LoanPerson<T>>();
  for (const l of [...loans].sort(newestFirst)) {
    const key = personKey(l.direction, l.counterparty_name);
    const p = byKey.get(key);
    if (p) p.loans.push(l);
    else byKey.set(key, { key, direction: l.direction, name: names.get(key) ?? l.counterparty_name, loans: [l], owed_minor: 0, archived: false, settled: true });
  }
  const people = [...byKey.values()];
  for (const p of people) {
    const counted = countedLoans(p.loans);
    p.owed_minor = loansOwed(counted);
    p.archived = counted.length === 0;
    p.settled = counted.length > 0 && counted.every((l) => owedOn(l) === 0);
  }
  return people;
}

/** Every loan with one person on one side, whatever the list's filters, newest first (their person page). */
export function personLoans<T extends LoanItem>(loans: readonly T[], direction: LoanItem['direction'], name: string): T[] {
  const key = personKey(direction, name);
  return loans.filter((l) => personKey(l.direction, l.counterparty_name) === key).sort(newestFirst);
}

/** A person's page: the side, and the name as that page and the list's person row show it. */
export interface LoanPersonRef {
  direction: LoanItem['direction'];
  name: string;
}

/**
 * The person's page that lists this loan (2026-12-29: a loan's page links back to it): the loan's current side
 * and name, matched the way personLoans() and the list's person rows match (personKey: spaces trimmed and
 * collapsed, case ignored), and named as their page names them (their newest loan's spelling).
 */
export function loanPersonOf(loans: readonly LoanItem[], loan: Pick<LoanItem, 'direction' | 'counterparty_name'>): LoanPersonRef {
  return { direction: loan.direction, name: personLoans(loans, loan.direction, loan.counterparty_name)[0]?.counterparty_name ?? loan.counterparty_name };
}

/** After deleting a loan: their person's page, or the Loans list. */
export type AfterLoanDelete = ({ to: 'person' } & LoanPersonRef) | { to: 'list' };

/**
 * Where to go after deleting a loan (2026-12-29, web and phone): that person's page on that side while they still
 * have other loans there, by the person page's own rule (personLoans, archived loans included), else the Loans list.
 * `loans` may hold the deleted loan or not; it is left out by its id. A loan with no name (old data) has no
 * person's page: the Loans list.
 */
export function afterLoanDelete(loans: readonly LoanItem[], deleted: Pick<LoanItem, 'id' | 'direction' | 'counterparty_name'>): AfterLoanDelete {
  if (!deleted.counterparty_name.trim()) return { to: 'list' };
  const left = personLoans(
    loans.filter((l) => l.id !== deleted.id),
    deleted.direction,
    deleted.counterparty_name,
  );
  return left[0] ? { to: 'person', direction: deleted.direction, name: left[0].counterparty_name } : { to: 'list' };
}

/** "1 loan", "3 loans". */
export const loanCountText = (n: number): string => `${n} ${n === 1 ? 'loan' : 'loans'}`;
