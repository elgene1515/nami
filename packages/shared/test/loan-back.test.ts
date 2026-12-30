// A loan's page and its person's page (2026-12-29): the person's page that
// lists a loan (its current side and name, matched as personLoans and the
// list's person rows match), and where to go after deleting a loan (their
// page while they still have loans on that side, else the Loans list).
import { describe, expect, it } from 'vitest';
import { afterLoanDelete, loanPeople, loanPersonOf, personLoans, type LoanItem } from '../src/loans';

let n = 0;
const L = (patch: Partial<LoanItem> = {}): LoanItem => ({
  id: `l-${++n}`,
  direction: 'lent',
  counterparty_name: 'Ana',
  principal_minor: 10000,
  outstanding_minor: 10000,
  started_on: '2026-12-01',
  due_on: null,
  terms_note: null,
  archived_at: null,
  created_at: `2026-12-01T00:00:0${n % 10}Z`,
  ...patch,
});

describe('loanPersonOf: the person\x27s page that lists this loan', () => {
  it('the loan\x27s side and name, named as their page and their list row name them (their newest loan\x27s spelling)', () => {
    const older = L({ counterparty_name: 'ana  santos', started_on: '2026-11-01' });
    const newer = L({ counterparty_name: 'Ana Santos', started_on: '2026-12-10' });
    const loans = [older, newer, L({ counterparty_name: 'Ben' })];
    expect(loanPersonOf(loans, older)).toEqual({ direction: 'lent', name: 'Ana Santos' });
    expect(loanPersonOf(loans, newer)).toEqual({ direction: 'lent', name: 'Ana Santos' });
    // The same name the list's person row shows (and links to).
    expect(loanPeople(loans).find((p) => p.key === 'lent|ana santos')!.name).toBe('Ana Santos');
    // That page lists the loan.
    const to = loanPersonOf(loans, older);
    expect(personLoans(loans, to.direction, to.name).map((l) => l.id)).toContain(older.id);
  });

  it('after an Edit that renames the person or changes the side, it follows the loan\x27s current name and side', () => {
    const other = L({ counterparty_name: 'Ana' });
    const loan = L({ counterparty_name: 'Ana' });
    const renamed = { ...loan, counterparty_name: ' Carla  Reyes ' };
    const moved = { ...loan, direction: 'borrowed' as const };
    for (const now of [renamed, moved]) {
      const loans = [other, now];
      const to = loanPersonOf(loans, now);
      expect(to.direction).toBe(now.direction);
      expect(personLoans(loans, to.direction, to.name).map((l) => l.id)).toEqual([now.id]);
    }
    expect(loanPersonOf([other, renamed], renamed).name).toBe(' Carla  Reyes ');
  });

  it('the loan alone (not in the list given) still gives its own side and name', () => {
    expect(loanPersonOf([], { direction: 'borrowed', counterparty_name: 'Dan' })).toEqual({ direction: 'borrowed', name: 'Dan' });
  });
});

describe('afterLoanDelete: the person\x27s page while they still have loans on that side, else the Loans list', () => {
  it('others left on that side: their page, named by their newest loan left', () => {
    const gone = L({ counterparty_name: 'Ana Santos', started_on: '2026-12-20' });
    const left = L({ counterparty_name: 'ana santos ', started_on: '2026-12-05' });
    expect(afterLoanDelete([gone, left], gone)).toEqual({ to: 'person', direction: 'lent', name: 'ana santos ' });
    // The deleted loan may already be gone from the list (the phone reads it after the delete).
    expect(afterLoanDelete([left], gone)).toEqual({ to: 'person', direction: 'lent', name: 'ana santos ' });
  });

  it('an archived loan left counts, as their page lists it', () => {
    const gone = L();
    expect(afterLoanDelete([gone, L({ archived_at: '2026-12-02T00:00:00Z' })], gone)).toMatchObject({ to: 'person', name: 'Ana' });
  });

  it('their last loan on that side: the Loans list (their loans on the other side, or other people, do not count)', () => {
    const gone = L();
    expect(afterLoanDelete([gone], gone)).toEqual({ to: 'list' });
    expect(afterLoanDelete([gone, L({ direction: 'borrowed' }), L({ counterparty_name: 'Ben' })], gone)).toEqual({ to: 'list' });
    expect(afterLoanDelete([], gone)).toEqual({ to: 'list' });
  });

  it('a loan with no name (old data) has no person\x27s page: the Loans list, even if other nameless loans are left', () => {
    const gone = L({ counterparty_name: '   ' });
    expect(afterLoanDelete([gone, L({ counterparty_name: '' })], gone)).toEqual({ to: 'list' });
  });

  it('the same rule as their page: what is left is exactly personLoans without the deleted loan', () => {
    const gone = L({ counterparty_name: 'Ana' });
    const loans = [gone, L({ counterparty_name: 'ANA' }), L({ counterparty_name: 'Ana', direction: 'borrowed' }), L({ counterparty_name: 'Anna' })];
    const page = personLoans(loans, 'lent', 'Ana').filter((l) => l.id !== gone.id);
    expect(page).toHaveLength(1);
    expect(afterLoanDelete(loans, gone)).toEqual({ to: 'person', direction: 'lent', name: page[0]!.counterparty_name });
  });
});
