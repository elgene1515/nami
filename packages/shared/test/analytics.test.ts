// Stage 4: the analytics sums, the date filter and the search (pure functions
// shared by the web and the phone).
import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  allocation,
  flowRows,
  flowTotals,
  fold,
  lastMonths,
  loanSplit,
  matchesSearch,
  monthLabel,
  monthlyFlow,
  percent,
  periodEndMonth,
  periodRange,
  stashSplit,
  topCategories,
  walletSplit,
  type FlowTransaction,
} from '../src/index';
import { emptyWalletForm, maskAccountNumber, walletKindChange, walletToForm, walletValues } from '../src/forms';

const W = (id: string, name: string, balance: number, stashed = 0, kind = 'cash') => ({ id, name, kind, balance_minor: balance, stashed_minor: stashed });

describe('Home: where the money is', () => {
  it('counts each peso once: stashed money comes out of its wallet, debts are not slices', () => {
    const a = allocation(
      [W('w1', 'Cash', 50000, 10000), W('w2', 'Bank', 200000, 50000, 'bank'), W('w3', 'Card', -30000, 0, 'credit')],
      [
        { id: 'l1', direction: 'lent', counterparty_name: 'Ana', outstanding_minor: 20000 },
        { id: 'l2', direction: 'borrowed', counterparty_name: 'Ben', outstanding_minor: 15000 },
        { id: 'l3', direction: 'lent', counterparty_name: 'Cy', outstanding_minor: 0 }, // settled
      ],
    );
    expect(a.parts).toEqual([
      { key: 'wallet:w2', label: 'Bank', minor: 150000 },
      { key: 'stashed', label: 'In stashes', minor: 60000 },
      { key: 'wallet:w1', label: 'Cash', minor: 40000 },
      { key: 'lent', label: 'Lent out (owed to you)', minor: 20000 },
    ]);
    expect(a.assets_minor).toBe(270000); // 50000 + 200000 + 20000
    expect(a.debts).toEqual([
      { key: 'wallet:w3', label: 'Card', minor: 30000 },
      { key: 'loan:l2', label: 'Borrowed from Ben', minor: 15000 },
    ]);
    expect(a.debts_minor).toBe(45000);
    expect(a.net_minor).toBe(225000);
    expect(a).toMatchObject({ available_minor: 190000, stashed_minor: 60000, lent_minor: 20000 });
  });

  it('a stash larger than its wallet counts only up to the balance; a stash on a card adds nothing', () => {
    const a = allocation([W('w1', 'Cash', 10000, 25000), W('w2', 'Card', -5000, 3000)], []);
    expect(a.parts).toEqual([{ key: 'stashed', label: 'In stashes', minor: 10000 }]);
    expect(a.assets_minor).toBe(10000);
    expect(a.debts_minor).toBe(5000);
  });

  it('nothing at all: no parts, zero totals', () => {
    expect(allocation([], [])).toMatchObject({ parts: [], debts: [], assets_minor: 0, net_minor: 0 });
  });

  it('refuses a total past the safe range instead of showing a wrong sum', () => {
    const big = Number.MAX_SAFE_INTEGER;
    expect(() => allocation([W('a', 'A', big), W('b', 'B', 1)], [])).toThrow(MoneyError);
  });

  it('folds a long list into "Other" so a chart has at most 6 slices', () => {
    const parts = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, label: `P${i}`, minor: (i + 1) * 100 }));
    const f = fold(parts, 6);
    expect(f).toHaveLength(6);
    expect(f.slice(0, 5).map((p) => p.minor)).toEqual([900, 800, 700, 600, 500]);
    expect(f[5]).toEqual({ key: 'other', label: 'Other (4)', minor: 100 + 200 + 300 + 400 });
    expect(fold(parts.slice(0, 3))).toHaveLength(3);
  });

  it('shows shares as whole percents, a sliver as <1%', () => {
    expect(percent(1, 3)).toBe('33%');
    expect(percent(1, 1000)).toBe('<1%');
    expect(percent(0, 1000)).toBe('0%');
    expect(percent(5, 0)).toBe('0%');
  });
});

describe('Wallets tab: by wallet and by kind', () => {
  it('splits the money per wallet and per kind; wallets below zero are debts', () => {
    const s = walletSplit([
      { id: 'a', name: 'Cash', kind: 'cash', balance_minor: 1000 },
      { id: 'b', name: 'BPI', kind: 'bank', balance_minor: 5000 },
      { id: 'c', name: 'BDO', kind: 'bank', balance_minor: 2000 },
      { id: 'd', name: 'Card', kind: 'credit', balance_minor: -700 },
      { id: 'e', name: 'Empty', kind: 'ewallet', balance_minor: 0 },
    ]);
    expect(s.byWallet.map((p) => [p.label, p.minor])).toEqual([
      ['BPI', 5000],
      ['BDO', 2000],
      ['Cash', 1000],
    ]);
    expect(s.byKind).toEqual([
      { key: 'bank', label: 'bank', minor: 7000 },
      { key: 'cash', label: 'cash', minor: 1000 },
    ]);
    expect(s.debts).toEqual([{ key: 'd', label: 'Card', minor: 700 }]);
    expect(s.total_minor).toBe(8000);
  });
});

const tx = (o: Partial<FlowTransaction> & { occurred_on: string; amount_minor: number }): FlowTransaction => ({ kind: 'expense', category_id: null, deleted_at: null, ...o });

describe('Transactions tab: income and expenses', () => {
  const list = [
    tx({ occurred_on: '2026-11-03', amount_minor: 500, category_id: 'food' }),
    tx({ occurred_on: '2026-12-01', amount_minor: 1500, category_id: 'food' }),
    tx({ occurred_on: '2026-12-02', amount_minor: 250, category_id: 'food' }),
    tx({ occurred_on: '2026-12-05', amount_minor: 900, category_id: 'rent' }),
    tx({ occurred_on: '2026-12-06', amount_minor: 100 }),
    tx({ occurred_on: '2026-12-15', amount_minor: 30000, kind: 'income', category_id: 'pay' }),
    tx({ occurred_on: '2026-12-16', amount_minor: 7777, kind: 'transfer' }),
    tx({ occurred_on: '2026-12-17', amount_minor: 4444, deleted_at: '2026-12-18T00:00:00.000Z' }),
  ];

  it('adds up per month, kind and category; transfers and deleted rows are left out', () => {
    expect(flowRows(list)).toEqual([
      { month: '2026-11', kind: 'expense', category_id: 'food', total_minor: 500, count: 1 },
      { month: '2026-12', kind: 'expense', category_id: null, total_minor: 100, count: 1 },
      { month: '2026-12', kind: 'expense', category_id: 'food', total_minor: 1750, count: 2 },
      { month: '2026-12', kind: 'expense', category_id: 'rent', total_minor: 900, count: 1 },
      { month: '2026-12', kind: 'income', category_id: 'pay', total_minor: 30000, count: 1 },
    ]);
    expect(flowRows(list, { from: '2026-12-02', to: '2026-12-05' }).map((r) => r.total_minor)).toEqual([250, 900]);
  });

  it('per month for a chart: months without any show 0', () => {
    expect(monthlyFlow(flowRows(list), lastMonths('2026-12', 3))).toEqual([
      { month: '2026-10', income_minor: 0, expense_minor: 0, cost_minor: 0 },
      { month: '2026-11', income_minor: 0, expense_minor: 500, cost_minor: 0 },
      { month: '2026-12', income_minor: 30000, expense_minor: 2750, cost_minor: 0 },
    ]);
    expect(flowTotals(flowRows(list))).toEqual({ income_minor: 30000, expense_minor: 3250, cost_minor: 0, spending_minor: 3250 });
  });

  it('top categories, largest first, with "No category" and a deleted one named', () => {
    const names: Record<string, string> = { food: 'Food', rent: 'Rent' };
    expect(topCategories(flowRows(list), 'expense', (id) => names[id])).toEqual([
      { key: 'food', label: 'Food', minor: 2250 },
      { key: 'rent', label: 'Rent', minor: 900 },
      { key: 'none', label: 'No category', minor: 100 },
    ]);
    expect(topCategories(flowRows(list), 'income', () => undefined)).toEqual([{ key: 'pay', label: 'Deleted category', minor: 30000 }]);
  });

  it('months across a year end, and their labels', () => {
    expect(lastMonths('2027-02', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthLabel('2026-12')).toBe('Dec');
    expect(monthLabel('2026-12', true)).toBe('December 2026');
  });
});

describe('Transactions: date filter', () => {
  it('year, month, day and range give the first and last day', () => {
    expect(periodRange({ mode: 'all' })).toEqual({ ok: true });
    expect(periodRange({ mode: 'year', year: '2026' })).toEqual({ ok: true, from: '2026-01-01', to: '2026-12-31' });
    expect(periodRange({ mode: 'month', month: '2028-02' })).toEqual({ ok: true, from: '2028-02-01', to: '2028-02-29' });
    expect(periodRange({ mode: 'month', month: '2026-02' })).toEqual({ ok: true, from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange({ mode: 'day', day: '2026-12-22' })).toEqual({ ok: true, from: '2026-12-22', to: '2026-12-22' });
    expect(periodRange({ mode: 'range', from: '2026-12-01', to: '2026-12-15' })).toEqual({ ok: true, from: '2026-12-01', to: '2026-12-15' });
    expect(periodRange({ mode: 'range', from: '2026-12-01' })).toEqual({ ok: true, from: '2026-12-01', to: undefined });
  });

  it('explains a choice that is incomplete or wrong', () => {
    expect(periodRange({ mode: 'year', year: '' })).toEqual({ ok: false, error: 'Pick a year' });
    expect(periodRange({ mode: 'month', month: '2026-13' })).toEqual({ ok: false, error: 'Pick a month' });
    expect(periodRange({ mode: 'day', day: '2026-02-30' })).toEqual({ ok: false, error: 'Pick a day' });
    expect(periodRange({ mode: 'range', from: '2026-12-15', to: '2026-12-01' })).toMatchObject({ ok: false });
  });

  it('charts end with the period\'s last month, or this month for an open or future period', () => {
    expect(periodEndMonth({ mode: 'year', year: '2025' }, '2026-12-23')).toBe('2025-12');
    expect(periodEndMonth({ mode: 'all' }, '2026-12-23')).toBe('2026-12');
    // A future period ends its chart with its own last month (code-review finding, stage 4).
    expect(periodEndMonth({ mode: 'year', year: '2027' }, '2026-12-23')).toBe('2027-12');
    expect(periodEndMonth({ mode: 'month', month: '2027-03' }, '2026-12-23')).toBe('2027-03');
    expect(periodEndMonth({ mode: 'range', from: '2026-01-01' }, '2026-12-23')).toBe('2026-12');
  });
});

describe('Transactions: search', () => {
  const t = { kind: 'expense', amount_minor: 125050, occurred_on: '2026-12-22', note: 'Groceries at SM' };
  const names = { wallet: 'BPI Savings', category: 'Food' };

  it('finds by note, category, wallet, type and date, ignoring case', () => {
    for (const q of ['groceries', 'SM', 'food', 'bpi', 'savings', 'expense', '2026-12-22', 'december', 'dec 22', '2026-12', 'groceries bpi']) {
      expect(matchesSearch(t, q, names), q).toBe(true);
    }
  });

  it('finds a date written with or without a zero-padded day', () => {
    const early = { ...t, occurred_on: '2026-12-05' };
    for (const q of ['Dec 5, 2026', 'Dec 05, 2026', 'December 05, 2026', 'dec 05']) expect(matchesSearch(early, q, names), q).toBe(true);
    expect(matchesSearch(early, 'Dec 15, 2026', names)).toBe(false);
  });

  it('finds by amount the way people type it', () => {
    for (const q of ['1250.50', '1,250.50', '1250.5', '₱1,250.50', '1250']) expect(matchesSearch(t, q, names), q).toBe(true);
    expect(matchesSearch({ ...t, amount_minor: 50000 }, '500', names)).toBe(true);
    expect(matchesSearch({ ...t, amount_minor: 50000 }, '₱500.00', names)).toBe(true);
  });

  it('every word must match; empty text matches everything', () => {
    expect(matchesSearch(t, 'groceries rent', names)).toBe(false);
    expect(matchesSearch(t, 'zzz', names)).toBe(false);
    expect(matchesSearch(t, '   ', names)).toBe(true);
    expect(matchesSearch({ ...t, note: null }, 'food', names)).toBe(true);
  });

  it('a transfer is found by either wallet', () => {
    const tr = { kind: 'transfer', amount_minor: 1000, occurred_on: '2026-12-01', note: null };
    expect(matchesSearch(tr, 'gcash', { wallet: 'BPI', toWallet: 'GCash' })).toBe(true);
    expect(matchesSearch(tr, 'transfer bpi', { wallet: 'BPI', toWallet: 'GCash' })).toBe(true);
  });
});

describe('Stashes and loans', () => {
  it('stash shares, largest first, empty stashes left out', () => {
    const s = stashSplit([
      { id: 'a', name: 'Trip', saved_minor: 3000 },
      { id: 'b', name: 'Fund', saved_minor: 9000 },
      { id: 'c', name: 'New', saved_minor: 0 },
    ]);
    expect(s.parts.map((p) => p.label)).toEqual(['Fund', 'Trip']);
    expect(s.total_minor).toBe(12000);
  });

  it('owed vs settled per side: owed + settled = principal + charges', () => {
    const s = loanSplit([
      { direction: 'lent', principal_minor: 10000, outstanding_minor: 6000, charged_minor: 1000, settled_minor: 5000 },
      { direction: 'lent', principal_minor: 2000, outstanding_minor: 0, charged_minor: 0, settled_minor: 2000 },
      { direction: 'borrowed', principal_minor: 5000, outstanding_minor: -100, charged_minor: 0, settled_minor: 5100 }, // overpaid
    ]);
    expect(s.lent).toEqual({ open_count: 1, settled_count: 1, owed_minor: 6000, settled_minor: 7000, total_minor: 13000 });
    expect(s.borrowed).toEqual({ open_count: 0, settled_count: 1, owed_minor: 0, settled_minor: 5100, total_minor: 5100 });
  });
});

describe('Wallet number in the form', () => {
  it('saves the number trimmed (spaces kept single), or null when empty', () => {
    const f = { ...emptyWalletForm(), name: 'BPI', kind: 'bank' as const, number: '  1234   5678-90 ' };
    expect(walletValues(f)).toMatchObject({ ok: true, values: { account_number: '1234 5678-90' } });
    expect(walletValues({ ...f, number: '' })).toMatchObject({ ok: true, values: { account_number: null } });
    expect(walletToForm({ name: 'BPI', kind: 'bank', opening_balance_minor: 0, color: null, account_number: '99' }).number).toBe('99');
  });

  it('explains a bad number', () => {
    const f = { ...emptyWalletForm(), name: 'BPI', kind: 'bank' as const };
    expect(walletValues({ ...f, number: '12<34' })).toEqual({ ok: false, errors: { number: 'Use letters, digits, spaces or dashes' } });
    expect(walletValues({ ...f, number: '1'.repeat(41) })).toEqual({ ok: false, errors: { number: 'At most 40 characters' } });
  });

  it('picking cash or "other" clears the number; bank, e-wallet and credit keep it', () => {
    const f = { ...emptyWalletForm(), kind: 'bank' as const, number: '1234' };
    expect(walletKindChange(f, 'cash').number).toBe('');
    expect(walletKindChange(f, 'other').number).toBe('');
    expect(walletKindChange(f, 'credit').number).toBe('1234');
    expect(walletKindChange(f, 'ewallet').number).toBe('1234');
  });

  it('masks all but the last 4 letters or digits', () => {
    expect(maskAccountNumber('1234 5678 9012')).toBe('•••• 9012');
    expect(maskAccountNumber('0917-123-4567')).toBe('•••• 4567');
    expect(maskAccountNumber('1234')).toBe('••••');
    expect(maskAccountNumber(null)).toBe('');
  });
});
