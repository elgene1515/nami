// Stage 5, the shared rules the web, the phone and the API all use: the
// cost of a transaction (ledger, flows, search, forms), spending limits
// (windows, sums, levels, words), the fold ids, the Home greeting and the
// stash delete question.
import { describe, expect, it } from 'vitest';
import { greeting, greetingName } from '../src/account';
import {
  COSTS_LABEL,
  flowRows,
  flowTotals,
  matchesSearch,
  monthNet,
  monthlyFlow,
  stashByWallet,
  stashDeleteText,
  topCategories,
} from '../src/analytics';
import { SpendingLimitRowSchema, TransactionRowSchema } from '../src/entities';
import { FOLD_IDS, foldsText, migrateFolds, parseFolds } from '../src/folds';
import { costHint, emptyLimitForm, emptyTransactionForm, limitValues, payingChange, transactionToForm, transactionValues } from '../src/forms';
import { payingDelta, walletBalances, type LedgerInput } from '../src/ledger';
import { WEEK_START_TEXT, limitDetail, limitLevel, limitPercent, limitProgress, limitSpent, limitTitle, limitWindow, limitsProgress } from '../src/limits';
import { MAX_MINOR } from '../src/money';

const W1 = '0190a000-0000-7000-8000-000000000001';
const W2 = '0190a000-0000-7000-8000-000000000002';
const C1 = '0190a000-0000-7000-8000-000000000003';
const U = '0190a000-0000-7000-8000-000000000009';

describe('the cost in the ledger', () => {
  it('payingDelta: expense and transfer pay amount + cost, income brings amount - cost; no cost is 0', () => {
    expect(payingDelta({ kind: 'expense', amount_minor: 1000, cost_minor: 10 })).toBe(-1010);
    expect(payingDelta({ kind: 'transfer', amount_minor: 1000, cost_minor: 10 })).toBe(-1010);
    expect(payingDelta({ kind: 'income', amount_minor: 1000, cost_minor: 10 })).toBe(990);
    expect(payingDelta({ kind: 'expense', amount_minor: 1000 })).toBe(-1000);
    expect(payingDelta({ kind: 'income', amount_minor: 1000, cost_minor: null })).toBe(1000);
  });

  it('balances: a transfer gives the other wallet the amount only; deleted rows do not count', () => {
    const live = { deleted_at: null };
    const input: LedgerInput = {
      wallets: [
        { id: W1, opening_balance_minor: 100000, ...live },
        { id: W2, opening_balance_minor: 0, ...live },
      ],
      transactions: [
        { id: 'a', kind: 'expense', wallet_id: W1, to_wallet_id: null, amount_minor: 1000, cost_minor: 10, ...live },
        { id: 'b', kind: 'income', wallet_id: W1, to_wallet_id: null, amount_minor: 5000, cost_minor: 20, ...live },
        { id: 'c', kind: 'transfer', wallet_id: W1, to_wallet_id: W2, amount_minor: 2000, cost_minor: 5, ...live },
        { id: 'd', kind: 'expense', wallet_id: W1, to_wallet_id: null, amount_minor: 999, cost_minor: 999, deleted_at: '2026-12-23T00:00:00.000Z' },
      ],
      loans: [],
      loan_entries: [],
      stashes: [],
      stash_movements: [],
    };
    const b = walletBalances(input);
    expect(b.get(W1)).toBe(100000 - 1010 + 4980 - 2005);
    expect(b.get(W2)).toBe(2000);
  });
});

describe('the cost in the charts, totals and search', () => {
  const txs = [
    { kind: 'expense', category_id: C1, amount_minor: 1000, cost_minor: 10, occurred_on: '2026-12-01' },
    { kind: 'income', category_id: null, amount_minor: 5000, cost_minor: 20, occurred_on: '2026-12-02' },
    { kind: 'transfer', category_id: null, amount_minor: 2000, cost_minor: 5, occurred_on: '2026-12-03' },
    { kind: 'expense', category_id: null, amount_minor: 300, occurred_on: '2026-11-30' },
  ];

  it('one cost row per month for every kind, transfers too; the same order as the API summary', () => {
    expect(flowRows(txs)).toEqual([
      { month: '2026-11', kind: 'expense', category_id: null, total_minor: 300, count: 1 },
      { month: '2026-12', kind: 'cost', category_id: null, total_minor: 35, count: 3 },
      { month: '2026-12', kind: 'expense', category_id: C1, total_minor: 1000, count: 1 },
      { month: '2026-12', kind: 'income', category_id: null, total_minor: 5000, count: 1 },
    ]);
  });

  it('per month, net = income - expenses - costs; spending = expenses + costs', () => {
    const [nov, dec] = monthlyFlow(flowRows(txs), ['2026-11', '2026-12']);
    expect(dec).toEqual({ month: '2026-12', income_minor: 5000, expense_minor: 1000, cost_minor: 35 });
    expect(monthNet(dec!)).toBe(3965);
    expect(monthNet(nov!)).toBe(-300);
    expect(flowTotals(flowRows(txs))).toEqual({ income_minor: 5000, expense_minor: 1300, cost_minor: 35, spending_minor: 1335 });
  });

  it('top spending has a "Costs (fees)" part; top income has none', () => {
    const top = topCategories(flowRows(txs), 'expense', (id) => (id === C1 ? 'Food' : undefined));
    expect(top).toContainEqual({ key: 'costs', label: COSTS_LABEL, minor: 35 });
    expect(top.map((p) => p.label)).toEqual(['Food', 'No category', COSTS_LABEL]);
    expect(topCategories(flowRows(txs), 'income', () => undefined).map((p) => p.key)).toEqual(['none']);
  });

  it('search finds a cost by its amount, or by "cost" / "fee"; not on entries without one', () => {
    const t = { kind: 'expense', amount_minor: 100000, cost_minor: 1500, occurred_on: '2026-12-05', note: null };
    expect(matchesSearch(t, '15.00')).toBe(true);
    expect(matchesSearch(t, '₱15')).toBe(true);
    expect(matchesSearch(t, 'fee')).toBe(true);
    expect(matchesSearch(t, 'cost 1,000')).toBe(true);
    expect(matchesSearch({ ...t, cost_minor: 0 }, 'fee')).toBe(false);
    expect(matchesSearch({ ...t, cost_minor: 0 }, '15.00')).toBe(false);
  });
});

describe('the cost in the forms and row rules', () => {
  const base = { ...emptyTransactionForm('2026-12-23', W1), amount: '100' };

  it('empty is 0; below 0 or not a number is refused; amount + cost past the cap is refused', () => {
    const ok = transactionValues(base);
    expect(ok.ok && ok.values.cost_minor).toBe(0);
    const fee = transactionValues({ ...base, cost: '2.50' });
    expect(fee.ok && fee.values.cost_minor).toBe(250);
    const neg = transactionValues({ ...base, cost: '-1' });
    expect(!neg.ok && neg.errors.cost).toBeTruthy();
    const big = transactionValues({ ...base, amount: String(MAX_MINOR / 100), cost: '1' });
    expect(big.ok).toBe(false);
    expect(transactionToForm({ ...rowOf({ cost_minor: 1250 }) } as never).cost).toBe('12.50');
    expect(transactionToForm({ ...rowOf({ cost_minor: 0 }) } as never).cost).toBe('');
  });

  it('payingChange and the hint say what the wallet pays', () => {
    expect(payingChange({ kind: 'expense', amount_minor: 1000, cost_minor: 5 })).toBe(-1005);
    expect(payingChange({ kind: 'income', amount_minor: 1000, cost_minor: 5 })).toBe(995);
    expect(payingChange({ kind: 'income', amount_minor: null as never, cost_minor: 5 })).toBeNull();
    expect(costHint('transfer')).toMatch(/other wallet gets the amount/);
  });

  it('the row rule refuses a cost below 0 or past the cap with the amount', () => {
    expect(TransactionRowSchema.safeParse(rowOf({ cost_minor: 10 })).success).toBe(true);
    expect(TransactionRowSchema.safeParse(rowOf({ cost_minor: -1 })).success).toBe(false);
    expect(TransactionRowSchema.safeParse(rowOf({ amount_minor: MAX_MINOR, cost_minor: 1 })).success).toBe(false);
  });
});

function rowOf(o: Record<string, unknown>) {
  return {
    id: '0190a000-0000-7000-8000-0000000000aa',
    user_id: U,
    created_at: '2026-12-23T00:00:00.000Z',
    updated_at: '2026-12-23T00:00:00.000Z',
    deleted_at: null,
    kind: 'expense',
    wallet_id: W1,
    to_wallet_id: null,
    category_id: null,
    amount_minor: 1000,
    cost_minor: 0,
    occurred_on: '2026-12-23',
    note: null,
    ...o,
  };
}

describe('spending limits', () => {
  const lim = (o: Record<string, unknown> = {}) => ({ id: 'l', name: null, period: 'month' as const, amount_minor: 10000, category_id: null, starts_on: null, ends_on: null, ...o });

  it('windows: weeks run Monday to Sunday; months and years whole; a range as given', () => {
    expect(WEEK_START_TEXT).toBe('Weeks run Monday to Sunday.');
    expect(limitWindow(lim({ period: 'week' }), '2026-12-23')).toEqual({ from: '2026-12-21', to: '2026-12-27' }); // a Wednesday
    expect(limitWindow(lim({ period: 'week' }), '2026-12-21')).toEqual({ from: '2026-12-21', to: '2026-12-27' }); // Monday
    expect(limitWindow(lim({ period: 'week' }), '2026-12-27')).toEqual({ from: '2026-12-21', to: '2026-12-27' }); // Sunday
    expect(limitWindow(lim({ period: 'week' }), '2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' }); // across the year
    expect(limitWindow(lim({ period: 'month' }), '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' }); // leap year
    expect(limitWindow(lim({ period: 'year' }), '2026-06-15')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(limitWindow(lim({ period: 'day' }), '2026-06-15')).toEqual({ from: '2026-06-15', to: '2026-06-15' });
    expect(limitWindow(lim({ period: 'range', starts_on: '2026-12-01', ends_on: '2026-12-10' }), '2026-12-23')).toEqual({ from: '2026-12-01', to: '2026-12-10' });
  });

  it('a week at the ends of the calendar gives 4-digit dates and stops at them (never "99-12-27" or "10000-01-02")', () => {
    expect(limitWindow(lim({ period: 'week' }), '9999-12-31')).toEqual({ from: '9999-12-27', to: '9999-12-31' });
    expect(limitWindow(lim({ period: 'week' }), '0100-01-01')).toEqual({ from: '0099-12-28', to: '0100-01-03' });
  });

  const txs = [
    { kind: 'expense', category_id: C1, amount_minor: 1000, cost_minor: 10, occurred_on: '2026-12-21' },
    { kind: 'expense', category_id: null, amount_minor: 500, occurred_on: '2026-12-27' },
    { kind: 'income', category_id: null, amount_minor: 9000, cost_minor: 30, occurred_on: '2026-12-22' },
    { kind: 'transfer', category_id: null, amount_minor: 100, cost_minor: 5, occurred_on: '2026-12-23' },
    { kind: 'expense', category_id: null, amount_minor: 700, occurred_on: '2026-12-20' },
    { kind: 'expense', category_id: C1, amount_minor: 4000, occurred_on: '2026-12-22', deleted_at: '2026-12-22T00:00:00.000Z' },
  ];

  it('spending = expense amounts + every cost in the window; by category when set; deleted rows do not count', () => {
    const week = { from: '2026-12-21', to: '2026-12-27' };
    expect(limitSpent({ category_id: null }, week, txs)).toBe(1010 + 500 + 30 + 5);
    expect(limitSpent({ category_id: C1 }, week, txs)).toBe(1010);
    expect(limitsProgress([lim({ period: 'week', amount_minor: 1500 })], txs, '2026-12-23')[0]).toMatchObject({ spent_minor: 1545, percent: 103, level: 'over' });
  });

  it('levels: normal below 80%, amber from 80% up to 100%, red over; the percent is rounded down', () => {
    expect(limitPercent(7999, 10000)).toBe(79);
    expect(limitLevel(7999, 10000)).toBe('ok');
    expect(limitLevel(8000, 10000)).toBe('near');
    expect(limitLevel(10000, 10000)).toBe('near');
    expect(limitLevel(10001, 10000)).toBe('over');
    expect(limitPercent(10001, 10000)).toBe(100);
    expect(limitPercent(0, 10000)).toBe(0);
  });

  it('a date range says when it has not started or has ended', () => {
    const range = lim({ period: 'range', starts_on: '2027-01-01', ends_on: '2027-01-31' });
    expect(limitProgress(range, limitWindow(range, '2026-12-23'), 0, '2026-12-23').when).toBe('upcoming');
    expect(limitProgress(range, limitWindow(range, '2027-02-01'), 0, '2027-02-01').when).toBe('ended');
    expect(limitProgress(range, limitWindow(range, '2027-01-15'), 0, '2027-01-15').when).toBeNull();
  });

  it('the words: name, else the category, else "All spending"; a category not on this device reads "Deleted category"', () => {
    const name = (id: string) => (id === C1 ? 'Food (archived)' : undefined);
    expect(limitTitle(lim({ name: 'Eating out' }), name)).toBe('Eating out');
    expect(limitTitle(lim({ category_id: C1 }), name)).toBe('Food (archived)');
    expect(limitTitle(lim({ category_id: W2 }), name)).toBe('Deleted category');
    expect(limitTitle(lim(), name)).toBe('All spending');
    const day = (d: string) => d;
    const p = limitProgress(lim({ name: 'Weekly', period: 'week' }), { from: '2026-12-21', to: '2026-12-27' }, 0, '2026-12-23');
    expect(limitDetail(p, name, day)).toBe('All spending · This week (2026-12-21 to 2026-12-27)');
  });

  it('the form: a positive amount; a range needs both dates, end not before start; only an expense category', () => {
    const f = { ...emptyLimitForm(), amount: '500' };
    expect(limitValues(f).ok).toBe(true);
    expect(limitValues({ ...f, amount: '0' }).ok).toBe(false);
    const range = limitValues({ ...f, period: 'range' });
    expect(!range.ok && range.errors.starts_on && range.errors.ends_on).toBeTruthy();
    const back = limitValues({ ...f, period: 'range', starts_on: '2026-12-31', ends_on: '2026-12-01' });
    expect(!back.ok && back.errors.ends_on).toBe('The end is before the start');
    const income = limitValues({ ...f, category_id: C1 }, () => 'income');
    expect(!income.ok && income.errors.category_id).toBeTruthy();
    const month = limitValues({ ...f, starts_on: '2026-12-01' });
    expect(month.ok && [month.values.starts_on, month.values.ends_on]).toEqual([null, null]);
  });

  it('the row rule: period, amount above 0, dates only (and both) for a range', () => {
    const row = (o: Record<string, unknown>) => ({
      id: '0190a000-0000-7000-8000-0000000000bb',
      user_id: U,
      created_at: '2026-12-23T00:00:00.000Z',
      updated_at: '2026-12-23T00:00:00.000Z',
      deleted_at: null,
      name: null,
      period: 'month',
      amount_minor: 100,
      currency_code: 'PHP',
      category_id: null,
      starts_on: null,
      ends_on: null,
      ...o,
    });
    expect(SpendingLimitRowSchema.safeParse(row({})).success).toBe(true);
    expect(SpendingLimitRowSchema.safeParse(row({ period: 'fortnight' })).success).toBe(false);
    expect(SpendingLimitRowSchema.safeParse(row({ amount_minor: 0 })).success).toBe(false);
    expect(SpendingLimitRowSchema.safeParse(row({ period: 'range' })).success).toBe(false);
    expect(SpendingLimitRowSchema.safeParse(row({ period: 'range', starts_on: '2026-12-01', ends_on: '2026-12-31' })).success).toBe(true);
    expect(SpendingLimitRowSchema.safeParse(row({ starts_on: '2026-12-01', ends_on: '2026-12-31' })).success).toBe(false);
  });
});

describe('the fold ids of stage 5', () => {
  it('the Wallets charts were folded one by one: the one Charts section starts folded only if both were', () => {
    expect(migrateFolds({ 'wallets.by-wallet': true, 'wallets.by-type': true, 'wallets.list': true })).toEqual({
      'wallets.list': true,
      [FOLD_IDS.walletsCharts]: true,
    });
    expect(migrateFolds({ 'wallets.by-type': true })).toEqual({});
    expect(migrateFolds({ 'wallets.list': true })).toEqual({ 'wallets.list': true });
    // Read back from storage the same way.
    expect(parseFolds('{"wallets.by-wallet":true,"wallets.by-type":true}')).toEqual({ 'wallets.charts': true });
    expect(parseFolds(foldsText({ 'transactions.history': true }))).toEqual({ 'transactions.history': true });
  });

  it('the ids are the ones the web and the phone use', () => {
    expect(FOLD_IDS).toEqual({
      walletsList: 'wallets.list',
      walletsCharts: 'wallets.charts',
      transactionsCharts: 'transactions.charts',
      transactionsHistory: 'transactions.history',
    });
  });
});

describe('Home: "Hi, <first name>!"', () => {
  it('the first name, else the username, else the part of the email before the @', () => {
    expect(greeting({ first_name: 'Ana', username: 'ana.r', email: 'ana@nami.local' })).toBe('Hi, Ana!');
    // A name with an s stays whole (the spaces between names fold to one).
    expect(greetingName({ first_name: '  Jess   Ann ', email: 'x@nami.local' })).toBe('Jess Ann');
    expect(greetingName({ first_name: ' ', username: 'ana.r', email: 'ana@nami.local' })).toBe('ana.r');
    expect(greetingName({ first_name: null, username: null, email: 'demo@nami.local' })).toBe('demo');
  });
});

describe('deleting a stash: the question', () => {
  it('names what each wallet gets back in its available balance, or says it holds nothing', () => {
    const moves = [
      { wallet_id: W1, kind: 'allocate', amount_minor: 3000 },
      { wallet_id: W1, kind: 'withdraw', amount_minor: 1000 },
      { wallet_id: W2, kind: 'allocate', amount_minor: 500 },
      { wallet_id: W2, kind: 'allocate', amount_minor: 9999, deleted_at: '2026-12-23T00:00:00.000Z' },
    ];
    const by = stashByWallet(moves);
    expect(by).toEqual([
      { wallet_id: W1, saved_minor: 2000 },
      { wallet_id: W2, saved_minor: 500 },
    ]);
    const names = (id: string) => (id === W1 ? 'Cash' : id === W2 ? 'Bank' : undefined);
    expect(stashDeleteText({ name: 'Trip' }, 4, by, names)).toBe(
      'Delete the stash "Trip" and its 4 movements? It still holds ₱25.00, which goes back to each wallet\'s available balance: ₱20.00 to Cash, ₱5.00 to Bank.',
    );
    expect(stashDeleteText({ name: 'Empty' }, 0, [], names)).toBe('Delete the stash "Empty"? It holds no money.');
  });

  it('a wallet with a negative share (more taken out there than set aside) is named too, and the total counts it (garp-stage5 M2)', () => {
    const names = (id: string) => (id === W1 ? 'Cash' : id === W2 ? 'Bank' : undefined);
    // ₱100 set aside from Cash, ₱50 taken out into Bank.
    const by = stashByWallet([
      { wallet_id: W1, kind: 'allocate', amount_minor: 10000 },
      { wallet_id: W2, kind: 'withdraw', amount_minor: 5000 },
    ]);
    expect(stashDeleteText({ name: 'Trip' }, 2, by, names)).toBe(
      'Delete the stash "Trip" and its 2 movements? It holds ₱50.00 in all. Deleting it changes what is available in each wallet (the balances stay): ₱100.00 more in Cash and ₱50.00 less in Bank. Less means more was taken out of the stash into that wallet than was set aside from it.',
    );
    // Only a negative share: the total is below 0 and nothing goes back.
    expect(stashDeleteText({ name: 'Odd' }, 1, [{ wallet_id: W2, saved_minor: -700 }], names)).toBe(
      'Delete the stash "Odd" and its 1 movement? It holds -₱7.00 in all. Deleting it changes what is available in each wallet (the balances stay): ₱7.00 less in Bank. Less means more was taken out of the stash into that wallet than was set aside from it.',
    );
  });
});
