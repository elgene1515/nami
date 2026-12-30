// The Loans list (2026-12-28): the search, the filters (start dates, type,
// status) and the grouping by person, shared by the web and the phone; and
// archived loans never counted in what is owed (the user's decision, same day).
import { describe, expect, it } from 'vitest';
import {
  LOAN_STATUS_LABEL,
  allArchived,
  amountTexts,
  countedLoans,
  dateTexts,
  defaultLoanFilters,
  filterLoans,
  loanCountText,
  loanPeople,
  loanSearchText,
  loanSplit,
  loanStatus,
  loansOwed,
  matchesLoanSearch,
  matchesLoanStatus,
  matchesSearch,
  newestFirst,
  personKey,
  personLoans,
  searchWords,
  type LoanFilters,
  type LoanItem,
} from '../src/index';

const TODAY = '2026-12-28';
let n = 0;
const L = (patch: Partial<LoanItem> = {}): LoanItem => ({
  id: `l${String(++n).padStart(3, '0')}`,
  direction: 'lent',
  counterparty_name: 'Ana',
  principal_minor: 100000,
  outstanding_minor: 100000,
  started_on: '2026-12-01',
  due_on: null,
  terms_note: null,
  archived_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  ...patch,
});
const ARCHIVED = '2026-12-20T03:00:00.000Z';
const F = (patch: Partial<LoanFilters> = {}): LoanFilters => ({ ...defaultLoanFilters(TODAY), ...patch });
const ids = (loans: readonly LoanItem[]) => loans.map((l) => l.id);

describe('the shared search pieces (also used by Transactions)', () => {
  it('amounts and dates in the forms people type, and the words of a search', () => {
    expect(amountTexts(125050)).toEqual(['1250.50', '1,250.50', '1250.5', '1,250.5']);
    expect(amountTexts(50000)).toEqual(['500.00', '500.00', '500', '500']);
    expect(dateTexts('2026-12-05')).toEqual(['2026-12-05', 'December 5, 2026', 'Dec 5, 2026', 'December 05, 2026', 'Dec 05, 2026']);
    expect(searchWords('  Ana ₱1,250.50 ')).toEqual(['ana', '1,250.50']);
    expect(searchWords('   ')).toEqual([]);
  });

  it('the Transactions search finds exactly what it found before the pieces were shared', () => {
    const t = { kind: 'expense', amount_minor: 125050, occurred_on: '2026-12-05', note: 'Rice' };
    for (const q of ['rice', 'expense', '2026-12-05', 'December 5, 2026', 'Dec 05', '1,250.50', '1250.5', '₱1250.50']) expect(matchesSearch(t, q), q).toBe(true);
    for (const q of ['income', 'Dec 15', '1,250.60']) expect(matchesSearch(t, q), q).toBe(false);
  });
});

describe('a loan\x27s status', () => {
  it('archived first, then settled, then overdue, else open', () => {
    expect(loanStatus(L(), TODAY)).toBe('open');
    expect(loanStatus(L({ due_on: '2026-12-27' }), TODAY)).toBe('overdue');
    expect(loanStatus(L({ due_on: TODAY }), TODAY)).toBe('open'); // due today is not overdue yet
    expect(loanStatus(L({ due_on: '2027-01-05' }), TODAY)).toBe('open');
    expect(loanStatus(L({ outstanding_minor: 0 }), TODAY)).toBe('settled');
    expect(loanStatus(L({ outstanding_minor: -500, due_on: '2026-12-01' }), TODAY)).toBe('settled'); // overpaid, past due
    expect(loanStatus(L({ archived_at: ARCHIVED, due_on: '2026-12-01' }), TODAY)).toBe('archived');
    expect(loanStatus(L({ archived_at: ARCHIVED, outstanding_minor: 0 }), TODAY)).toBe('archived');
  });

  it('the Status filter: Open includes the overdue loans; All shows every loan', () => {
    const open = L();
    const overdue = L({ due_on: '2026-12-01' });
    const settled = L({ outstanding_minor: 0 });
    const archived = L({ archived_at: ARCHIVED });
    const all = [open, overdue, settled, archived];
    const pick = (status: LoanFilters['status']) => ids(all.filter((l) => matchesLoanStatus(l, status, TODAY)));
    expect(pick('open')).toEqual(ids([open, overdue]));
    expect(pick('overdue')).toEqual(ids([overdue]));
    expect(pick('settled')).toEqual(ids([settled]));
    expect(pick('archived')).toEqual(ids([archived]));
    expect(pick('all')).toEqual(ids(all));
  });
});

describe('the search', () => {
  const loan = L({
    counterparty_name: 'Ana Cruz',
    terms_note: 'Pay back after the fiesta',
    principal_minor: 125050,
    outstanding_minor: 75000,
    started_on: '2026-12-20',
    due_on: '2027-01-05',
  });

  it('finds the name and the terms, in any case', () => {
    for (const q of ['ana', 'CRUZ', 'an', 'fiesta', 'pay back']) expect(matchesLoanSearch(loan, q), q).toBe(true);
    expect(matchesLoanSearch(loan, 'ben')).toBe(false);
  });

  it('finds the principal and what is still owed, the way people type amounts', () => {
    for (const q of ['1250.50', '1,250.50', '1250.5', '₱1,250.50', '750', '750.00', '₱750']) expect(matchesLoanSearch(loan, q), q).toBe(true);
    expect(matchesLoanSearch(loan, '999')).toBe(false);
  });

  it('a settled or overpaid loan is found by its principal only (nothing is owed, and no minus sign)', () => {
    const overpaid = L({ principal_minor: 123456, outstanding_minor: -500 });
    expect(matchesLoanSearch(overpaid, '1,234.56')).toBe(true);
    // "0.00" would be the 0 owed; "5.00" and "-5." the overpaid amount.
    for (const q of ['0.00', '5.00', '-5.']) expect(matchesLoanSearch(overpaid, q), q).toBe(false);
    expect(loanSearchText(overpaid)).not.toMatch(/-\d*\./);
  });

  it('finds the start and the due date in every form (also a zero-padded day and the month alone)', () => {
    for (const q of ['2026-12-20', 'December 20, 2026', 'Dec 20', 'dec', '2027-01-05', 'Jan 05, 2027', 'January 5', 'jan']) {
      expect(matchesLoanSearch(loan, q), q).toBe(true);
    }
    expect(matchesLoanSearch(loan, 'Dec 21')).toBe(false);
    expect(matchesLoanSearch(L({ due_on: null, started_on: '2026-11-02' }), 'jan')).toBe(false);
  });

  it('every word must match; empty text matches every loan', () => {
    expect(matchesLoanSearch(loan, 'ana 750')).toBe(true);
    expect(matchesLoanSearch(loan, 'ana 999')).toBe(false);
    expect(matchesLoanSearch(loan, '   ')).toBe(true);
    expect(matchesLoanSearch(L({ terms_note: null }), 'ana')).toBe(true);
  });
});

describe('the filters together', () => {
  it('at first: every start date, both sides, open loans (overdue too), no search; the order is kept', () => {
    const f = defaultLoanFilters(TODAY);
    expect(f).toMatchObject({ query: '', type: '', status: 'open', period: { mode: 'all', year: '2026', month: '2026-12', day: TODAY } });
    const a = L({ started_on: '2026-12-10' });
    const b = L({ direction: 'borrowed', started_on: '2025-03-01', due_on: '2025-04-01' }); // overdue
    const settled = L({ outstanding_minor: 0 });
    const archived = L({ archived_at: ARCHIVED });
    expect(ids(filterLoans([a, settled, b, archived], f, TODAY))).toEqual(ids([a, b]));
  });

  it('Type shows one side', () => {
    const lent = L();
    const borrowed = L({ direction: 'borrowed' });
    expect(ids(filterLoans([lent, borrowed], F({ type: 'lent' }), TODAY))).toEqual(ids([lent]));
    expect(ids(filterLoans([lent, borrowed], F({ type: 'borrowed' }), TODAY))).toEqual(ids([borrowed]));
    expect(ids(filterLoans([lent, borrowed], F({ type: '' }), TODAY))).toEqual(ids([lent, borrowed]));
  });

  it('the dates go by the start date: year, month, day, or a range with either end open', () => {
    const nov30 = L({ started_on: '2026-11-30', due_on: '2026-12-15' });
    const dec1 = L({ started_on: '2026-12-01' });
    const dec31 = L({ started_on: '2026-12-31' });
    const jan = L({ started_on: '2027-01-01' });
    const all = [nov30, dec1, dec31, jan];
    const by = (period: LoanFilters['period']) => ids(filterLoans(all, F({ period, status: 'all' }), TODAY));
    expect(by({ mode: 'month', month: '2026-12' })).toEqual(ids([dec1, dec31])); // not by the due date
    expect(by({ mode: 'year', year: '2026' })).toEqual(ids([nov30, dec1, dec31]));
    expect(by({ mode: 'day', day: '2026-12-01' })).toEqual(ids([dec1]));
    expect(by({ mode: 'range', from: '2026-12-01', to: '' })).toEqual(ids([dec1, dec31, jan]));
    expect(by({ mode: 'range', from: '', to: '2026-12-01' })).toEqual(ids([nov30, dec1]));
    expect(by({ mode: 'all' })).toEqual(ids(all));
  });

  it('incomplete or wrong dates match nothing (the screens show the reason, as Transactions does)', () => {
    const all = [L(), L({ started_on: '2026-12-31' })];
    expect(filterLoans(all, F({ period: { mode: 'range', from: '2026-12-31', to: '2026-12-01' } }), TODAY)).toEqual([]);
    expect(filterLoans(all, F({ period: { mode: 'month', month: '' } }), TODAY)).toEqual([]);
    expect(filterLoans(all, F({ period: { mode: 'day', day: '2026-02-30' } }), TODAY)).toEqual([]);
  });

  it('every filter must match at once', () => {
    const want = L({ counterparty_name: 'Ana', direction: 'borrowed', started_on: '2026-12-05', due_on: '2026-12-20' });
    const otherSide = L({ counterparty_name: 'Ana', direction: 'lent', started_on: '2026-12-05', due_on: '2026-12-20' });
    const notOverdue = L({ counterparty_name: 'Ana', direction: 'borrowed', started_on: '2026-12-05' });
    const otherName = L({ counterparty_name: 'Ben', direction: 'borrowed', started_on: '2026-12-05', due_on: '2026-12-20' });
    const otherMonth = L({ counterparty_name: 'Ana', direction: 'borrowed', started_on: '2026-11-05', due_on: '2026-12-20' });
    const f = F({ query: 'ana', type: 'borrowed', status: 'overdue', period: { mode: 'month', month: '2026-12' } });
    expect(ids(filterLoans([want, otherSide, notOverdue, otherName, otherMonth], f, TODAY))).toEqual(ids([want]));
  });
});

describe('people', () => {
  it('a person is the side and the name, trimmed, inner spaces as one, case ignored', () => {
    expect(personKey('lent', '  Ana   Cruz ')).toBe(personKey('lent', 'ana cruz'));
    expect(personKey('lent', 'Ana')).not.toBe(personKey('lent', 'Ana S.')); // two people (accepted)
    expect(personKey('lent', 'Ana')).not.toBe(personKey('borrowed', 'Ana'));
  });

  it('one row per person: how many loans, the sum still owed (overpaid counts 0), Settled when none is owed', () => {
    const people = loanPeople([
      L({ counterparty_name: 'Ana', outstanding_minor: 30000, started_on: '2026-12-01' }),
      L({ counterparty_name: 'ana ', outstanding_minor: -2000, started_on: '2026-11-01' }),
      L({ counterparty_name: 'Ana', outstanding_minor: 5000, started_on: '2026-10-01' }),
      L({ counterparty_name: 'Ben', outstanding_minor: 0, started_on: '2026-12-10' }),
      L({ counterparty_name: 'Ben', outstanding_minor: -100, started_on: '2026-09-10' }),
      L({ counterparty_name: 'Ana', direction: 'borrowed', outstanding_minor: 700, started_on: '2026-08-01' }),
    ]);
    // The person with the newest loan first.
    expect(people.map((p) => [p.direction, p.name, p.loans.length, p.owed_minor, p.settled])).toEqual([
      ['lent', 'Ben', 2, 0, true],
      ['lent', 'Ana', 3, 35000, false],
      ['borrowed', 'Ana', 1, 700, false],
    ]);
    expect(loanCountText(1)).toBe('1 loan');
    expect(loanCountText(3)).toBe('3 loans');
  });

  it('the name is the one on their newest loan among every loan, whatever the filters', () => {
    const old = L({ counterparty_name: 'ana', started_on: '2026-01-01', outstanding_minor: 100 });
    const newest = L({ counterparty_name: 'Ana Cruz', started_on: '2026-12-01', outstanding_minor: 0 });
    const alias = L({ counterparty_name: 'ANA  CRUZ', started_on: '2026-02-01', outstanding_minor: 100 });
    // Only the open ones match; the name still comes from the newest loan of all.
    const [p] = loanPeople([alias], [old, newest, alias]);
    expect(p).toMatchObject({ name: 'Ana Cruz', loans: [alias] });
    // Without the second list: the newest of the loans given.
    expect(loanPeople([alias, L({ counterparty_name: 'Ana cruz', started_on: '2026-03-01' })])[0]!.name).toBe('Ana cruz');
  });

  it('newest first: by start date, then the time it was added, then id (the API\x27s order)', () => {
    const a = L({ id: 'a', started_on: '2026-12-01', created_at: '2026-12-01T01:00:00.000Z' });
    const b = L({ id: 'b', started_on: '2026-12-01', created_at: '2026-12-01T02:00:00.000Z' });
    const c = L({ id: 'c', started_on: '2026-12-01', created_at: '2026-12-01T02:00:00.000Z' });
    const d = L({ id: 'd', started_on: '2026-12-02', created_at: '2026-11-01T00:00:00.000Z' });
    expect(ids([a, b, c, d].sort(newestFirst))).toEqual(['d', 'c', 'b', 'a']);
  });

  it('a person\x27s page: every loan with them on that side, settled and archived too, newest first', () => {
    const open = L({ counterparty_name: 'Ana', started_on: '2026-12-01' });
    const settled = L({ counterparty_name: ' ana', outstanding_minor: 0, started_on: '2026-12-15' });
    const archived = L({ counterparty_name: 'ANA', archived_at: ARCHIVED, started_on: '2026-06-01' });
    const borrowed = L({ counterparty_name: 'Ana', direction: 'borrowed' });
    const other = L({ counterparty_name: 'Ana S.' });
    expect(ids(personLoans([open, settled, archived, borrowed, other], 'lent', 'Ana'))).toEqual(ids([settled, open, archived]));
    expect(ids(personLoans([open, borrowed], 'borrowed', 'ana'))).toEqual(ids([borrowed]));
    expect(personLoans([open], 'lent', 'Nobody')).toEqual([]);
  });

  it('a sum too large to show exactly is null, never a wrong number', () => {
    const big = Number.MAX_SAFE_INTEGER;
    expect(loansOwed([L({ outstanding_minor: big }), L({ outstanding_minor: 1 })])).toBeNull();
    expect(loansOwed([L({ outstanding_minor: 100 }), L({ outstanding_minor: -50 })])).toBe(100);
    expect(loanPeople([L({ outstanding_minor: big }), L({ outstanding_minor: 1 })])[0]).toMatchObject({ owed_minor: null, settled: false });
  });
});

describe('archived loans never count toward what is owed (the user\x27s decision, 2026-12-28)', () => {
  // Ana: an open loan of ₱1,000 and an archived one of ₱500, still unpaid.
  const open = L({ counterparty_name: 'Ana', principal_minor: 100000, outstanding_minor: 100000, started_on: '2026-12-10' });
  const archived = L({ counterparty_name: 'ana ', principal_minor: 50000, outstanding_minor: 50000, archived_at: ARCHIVED, started_on: '2026-11-10' });
  const ana = [open, archived];
  const rows = (loans: LoanItem[], status: LoanFilters['status']) => loanPeople(filterLoans(loans, F({ status }), TODAY), loans);

  it('Ana: her page lists both loans and says ₱1,000; her row says ₱1,000 under Open and under All', () => {
    const theirs = personLoans(ana, 'lent', 'Ana');
    expect(ids(theirs)).toEqual(ids([open, archived]));
    expect(loansOwed(theirs)).toBe(100000);
    for (const status of ['open', 'all'] as const) {
      const people = rows(ana, status);
      expect(people, status).toHaveLength(1);
      expect(people[0], status).toMatchObject({ name: 'Ana', owed_minor: 100000, archived: false, settled: false });
    }
    // The list and her page show the same number; under All her row holds both loans, under Open only the open one.
    expect(rows(ana, 'all')[0]!.loans).toHaveLength(2);
    expect(rows(ana, 'open')[0]!.loans).toHaveLength(1);
    expect(loanCountText(rows(ana, 'all')[0]!.loans.length)).toBe('2 loans');
  });

  it('a row whose matching loans are all archived (Status = Archived) is marked archived, never a settled 0', () => {
    const found = filterLoans(ana, F({ status: 'archived' }), TODAY);
    expect(ids(found)).toEqual(ids([archived]));
    const [row] = loanPeople(found, ana);
    expect(row).toMatchObject({ name: 'Ana', archived: true, settled: false, owed_minor: 0 });
    // The Lent side's header shows "Archived" too, and there are no tiles or charts.
    expect(allArchived(found)).toBe(true);
    expect(countedLoans(found)).toEqual([]);
    // Her page says "Archived" (not ₱0) only when every loan of hers is archived; with the open one it says ₱1,000.
    expect(allArchived(personLoans([archived], 'lent', 'Ana'))).toBe(true);
    expect(allArchived(personLoans(ana, 'lent', 'Ana'))).toBe(false);
    // Two archived loans, one of them settled: still archived, not settled.
    const two = loanPeople([archived, L({ counterparty_name: 'Ana', outstanding_minor: 0, archived_at: ARCHIVED })]);
    expect(two[0]).toMatchObject({ archived: true, settled: false, owed_minor: 0 });
  });

  it('a settled loan next to an archived unpaid one: the row says Settled (the archived one does not count)', () => {
    const paid = L({ counterparty_name: 'Ana', outstanding_minor: 0, started_on: '2026-12-15' });
    const [row] = rows([paid, archived], 'all');
    expect(row).toMatchObject({ owed_minor: 0, archived: false, settled: true });
    expect(row!.loans).toHaveLength(2);
  });

  it('under All: the Lent and Borrowed totals and the tiles count only the loans not archived', () => {
    const ben = L({ counterparty_name: 'Ben', direction: 'borrowed', principal_minor: 30000, outstanding_minor: 20000 });
    const benArchived = L({ counterparty_name: 'Ben', direction: 'borrowed', principal_minor: 70000, outstanding_minor: 70000, archived_at: ARCHIVED });
    const cara = L({ counterparty_name: 'Cara', principal_minor: 40000, outstanding_minor: 0 });
    const found = filterLoans([...ana, ben, benArchived, cara], F({ status: 'all' }), TODAY);
    expect(found).toHaveLength(5);
    const side = (dir: LoanItem['direction']) => found.filter((l) => l.direction === dir);
    // The section totals.
    expect(loansOwed(side('lent'))).toBe(100000);
    expect(loansOwed(side('borrowed'))).toBe(20000);
    expect(allArchived(side('lent'))).toBe(false);
    expect(allArchived(side('borrowed'))).toBe(false);
    // The tiles and the charts: loanSplit over countedLoans (as both screens do).
    const counted = countedLoans(found);
    expect(ids(counted)).toEqual(ids([open, ben, cara]));
    const tiles = loanSplit(counted.map((l) => ({ ...l, charged_minor: 0, settled_minor: l.principal_minor - l.outstanding_minor })));
    expect(tiles.lent).toEqual({ open_count: 1, settled_count: 1, owed_minor: 100000, settled_minor: 40000, total_minor: 140000 });
    expect(tiles.borrowed).toEqual({ open_count: 1, settled_count: 0, owed_minor: 20000, settled_minor: 10000, total_minor: 30000 });
    // The rows: Ana ₱1,000, Cara Settled, Ben ₱200 (his archived ₱700 left out).
    const people = loanPeople(found, found);
    const byName = new Map(people.map((p) => [p.name.trim(), p]));
    expect(byName.get('Ana')).toMatchObject({ owed_minor: 100000, archived: false, settled: false });
    expect(byName.get('Cara')).toMatchObject({ owed_minor: 0, archived: false, settled: true });
    expect(byName.get('Ben')).toMatchObject({ owed_minor: 20000, archived: false, settled: false });
  });

  it('a person\x27s page badges an archived loan "Archived, not counted"; the helpers keep the order and need a loan', () => {
    expect(LOAN_STATUS_LABEL.archived).toBe('Archived, not counted');
    expect(LOAN_STATUS_LABEL[loanStatus(archived, TODAY)]).toBe('Archived, not counted');
    expect(allArchived([])).toBe(false);
    const a = L();
    const b = L({ archived_at: ARCHIVED });
    const c = L();
    expect(ids(countedLoans([c, b, a]))).toEqual(ids([c, a]));
    expect(loansOwed([b])).toBe(0);
  });
});
