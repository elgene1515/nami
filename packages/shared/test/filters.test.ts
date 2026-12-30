// The shared filter rules (2026-12-29): the starting values of the
// Transactions and Loans filters, when the filters in effect differ from them
// ("Clear filters" shows only then), and the Transactions wallet, type and
// cost rules the phone shares with the server and the web.
import { describe, expect, it } from 'vitest';
import {
  ALL_WALLETS,
  TRANSACTION_TYPE_OPTIONS,
  costCounts,
  defaultLoanFilters,
  defaultTransactionFilters,
  loanFiltersChanged,
  matchesWalletAndType,
  periodInEffect,
  transactionFiltersChanged,
  type LoanFilters,
  type TransactionFilters,
} from '../src';

const TODAY = '2026-12-29';
const tx = (patch: Partial<TransactionFilters> = {}): TransactionFilters => ({ ...defaultTransactionFilters(TODAY), ...patch });
const loans = (patch: Partial<LoanFilters> = {}): LoanFilters => ({ ...defaultLoanFilters(TODAY), ...patch });

describe('the starting values', () => {
  it('Transactions: this month, every wallet and type, no search', () => {
    expect(defaultTransactionFilters(TODAY)).toEqual({
      walletId: '',
      kind: '',
      period: { mode: 'month', month: '2026-12', year: '2026', day: '2026-12-29' },
      query: '',
    });
  });

  it('Loans: open loans, every date, lent and borrowed, no search', () => {
    expect(defaultLoanFilters(TODAY)).toMatchObject({ query: '', type: '', status: 'open', period: { mode: 'all' } });
  });

  it('the type choices and the first wallet choice, in the web\x27s words', () => {
    expect(TRANSACTION_TYPE_OPTIONS).toEqual([
      { value: '', label: 'All types' },
      { value: 'expense', label: 'Expense' },
      { value: 'income', label: 'Income' },
      { value: 'transfer', label: 'Transfer' },
      { value: 'cost', label: 'With a cost' },
    ]);
    expect(ALL_WALLETS).toBe('All wallets');
  });
});

describe('"Clear filters" shows only while the filters in effect differ from the start', () => {
  it('a period counts by its mode and that mode\x27s dates only', () => {
    expect(periodInEffect({ mode: 'all', year: '2020', month: '2020-01' })).toBe('all');
    expect(periodInEffect({ mode: 'month', month: '2026-12', year: '1999', day: '1999-01-01', from: 'x' })).toBe('month 2026-12');
    expect(periodInEffect({ mode: 'year', year: '2026', month: '2020-01' })).toBe('year 2026');
    expect(periodInEffect({ mode: 'day', day: '2026-12-29' })).toBe('day 2026-12-29');
    expect(periodInEffect({ mode: 'range', from: '2026-12-01' })).toBe('range 2026-12-01 ');
    expect(periodInEffect({ mode: 'range', from: '', to: '' })).toBe(periodInEffect({ mode: 'range' }));
  });

  it('Transactions: the start is not a change; a wallet, a type, other dates or a search is', () => {
    expect(transactionFiltersChanged(tx(), TODAY)).toBe(false);
    expect(transactionFiltersChanged(tx({ walletId: 'w1' }), TODAY)).toBe(true);
    expect(transactionFiltersChanged(tx({ kind: 'cost' }), TODAY)).toBe(true);
    expect(transactionFiltersChanged(tx({ kind: 'transfer' }), TODAY)).toBe(true);
    expect(transactionFiltersChanged(tx({ query: 'rice' }), TODAY)).toBe(true);
    expect(transactionFiltersChanged(tx({ period: { mode: 'month', month: '2026-11' } }), TODAY)).toBe(true);
    expect(transactionFiltersChanged(tx({ period: { mode: 'year', year: '2026' } }), TODAY)).toBe(true);
    expect(transactionFiltersChanged(tx({ period: { mode: 'all' } }), TODAY)).toBe(true);
    // A range covering this month exactly still shows Range, so it differs.
    expect(transactionFiltersChanged(tx({ period: { mode: 'range', from: '2026-12-01', to: '2026-12-31' } }), TODAY)).toBe(true);
  });

  it('Transactions: only spaces typed, or other modes\x27 dates kept for later, are no change', () => {
    expect(transactionFiltersChanged(tx({ query: '   ' }), TODAY)).toBe(false);
    expect(transactionFiltersChanged(tx({ period: { mode: 'month', month: '2026-12', year: '2020', day: '2020-02-02', from: '2020-01-01', to: '2020-01-31' } }), TODAY)).toBe(false);
  });

  it('Transactions: when the month moves on, last month is a change (Clear brings this month)', () => {
    expect(transactionFiltersChanged(defaultTransactionFilters('2026-11-30'), TODAY)).toBe(true);
    expect(transactionFiltersChanged(defaultTransactionFilters('2026-12-01'), TODAY)).toBe(false);
  });

  it('Loans: the start is not a change; a status, a side, dates or a search is', () => {
    expect(loanFiltersChanged(loans(), TODAY)).toBe(false);
    expect(loanFiltersChanged(loans({ status: 'all' }), TODAY)).toBe(true);
    expect(loanFiltersChanged(loans({ status: 'overdue' }), TODAY)).toBe(true);
    expect(loanFiltersChanged(loans({ type: 'lent' }), TODAY)).toBe(true);
    expect(loanFiltersChanged(loans({ query: 'ana' }), TODAY)).toBe(true);
    expect(loanFiltersChanged(loans({ period: { ...loans().period, mode: 'month' } }), TODAY)).toBe(true);
    // Every date, whatever the year or month kept for later; only spaces typed.
    expect(loanFiltersChanged(loans({ period: { mode: 'all', year: '2020', month: '2020-01', day: '2020-01-01', from: '2020-01-01', to: '' } }), TODAY)).toBe(false);
    expect(loanFiltersChanged(loans({ query: '  ' }), TODAY)).toBe(false);
  });
});

describe('the wallet, type and cost rules (as the server\x27s list and the web\x27s totals)', () => {
  const A = 'wallet-a';
  const B = 'wallet-b';
  const rows = {
    expenseA: { kind: 'expense', wallet_id: A, to_wallet_id: null, cost_minor: 1500 },
    incomeB: { kind: 'income', wallet_id: B, to_wallet_id: null, cost_minor: 0 },
    transferAB: { kind: 'transfer', wallet_id: A, to_wallet_id: B, cost_minor: 2500 },
    transferBA: { kind: 'transfer', wallet_id: B, to_wallet_id: A, cost_minor: 0 },
  };
  const ids = (walletId: string, kind: Parameters<typeof matchesWalletAndType>[2]) =>
    Object.entries(rows)
      .filter(([, t]) => matchesWalletAndType(t, walletId, kind))
      .map(([k]) => k);

  it('a wallet matches the wallet an entry leaves and the wallet a transfer goes into', () => {
    expect(ids('', '')).toEqual(['expenseA', 'incomeB', 'transferAB', 'transferBA']);
    expect(ids(A, '')).toEqual(['expenseA', 'transferAB', 'transferBA']);
    expect(ids(B, '')).toEqual(['incomeB', 'transferAB', 'transferBA']);
    expect(ids('wallet-c', '')).toEqual([]);
  });

  it('a type matches its kind; "With a cost" is every entry with a cost, whatever its kind', () => {
    expect(ids('', 'expense')).toEqual(['expenseA']);
    expect(ids('', 'income')).toEqual(['incomeB']);
    expect(ids('', 'transfer')).toEqual(['transferAB', 'transferBA']);
    expect(ids('', 'cost')).toEqual(['expenseA', 'transferAB']);
    expect(ids(B, 'cost')).toEqual(['transferAB']);
    expect(ids(B, 'transfer')).toEqual(['transferAB', 'transferBA']);
  });

  it('with a wallet picked, only the costs that wallet paid count (a transfer into it is listed, its cost is the other wallet\x27s)', () => {
    expect(costCounts(rows.transferAB, '')).toBe(true);
    expect(costCounts(rows.transferAB, A)).toBe(true);
    expect(costCounts(rows.transferAB, B)).toBe(false);
    expect(costCounts(rows.expenseA, A)).toBe(true);
    expect(costCounts(rows.expenseA, B)).toBe(false);
  });
});
