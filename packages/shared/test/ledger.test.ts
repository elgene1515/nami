import { describe, expect, it } from 'vitest';
import { loanOutstanding, stashSaved, walletBalances, walletSummaries, type LedgerInput } from '../src';

const live = { deleted_at: null };

function sample(): LedgerInput {
  return {
    wallets: [
      { id: 'cash', opening_balance_minor: 100000, ...live },
      { id: 'gcash', opening_balance_minor: 50000, ...live },
      { id: 'old', opening_balance_minor: 999, deleted_at: '2026-12-01T00:00:00.000Z' },
    ],
    transactions: [
      { id: 't1', kind: 'expense', wallet_id: 'cash', to_wallet_id: null, amount_minor: 20000, ...live },
      { id: 't2', kind: 'income', wallet_id: 'gcash', to_wallet_id: null, amount_minor: 30000, ...live },
      { id: 't3', kind: 'transfer', wallet_id: 'cash', to_wallet_id: 'gcash', amount_minor: 10000, ...live },
      { id: 't4', kind: 'expense', wallet_id: 'cash', to_wallet_id: null, amount_minor: 77777, deleted_at: '2026-12-02T00:00:00.000Z' },
    ],
    loans: [
      { id: 'lent', direction: 'lent', principal_minor: 500000, wallet_id: 'gcash', ...live },
      { id: 'borrowed', direction: 'borrowed', principal_minor: 200000, wallet_id: 'cash', ...live },
      { id: 'untracked', direction: 'lent', principal_minor: 1000, wallet_id: null, ...live },
    ],
    loan_entries: [
      { id: 'e1', loan_id: 'lent', kind: 'payment', amount_minor: 100000, wallet_id: 'cash', ...live },
      { id: 'e2', loan_id: 'lent', kind: 'charge', amount_minor: 5000, wallet_id: null, ...live },
      { id: 'e3', loan_id: 'borrowed', kind: 'payment', amount_minor: 50000, wallet_id: 'cash', ...live },
      { id: 'e4', loan_id: 'borrowed', kind: 'writeoff', amount_minor: 10000, wallet_id: null, ...live },
      { id: 'e5', loan_id: 'missing-loan', kind: 'payment', amount_minor: 1, wallet_id: 'cash', ...live },
    ],
    stashes: [
      { id: 'fund', ...live },
      { id: 'gone', deleted_at: '2026-12-03T00:00:00.000Z' },
    ],
    stash_movements: [
      { id: 'm1', stash_id: 'fund', wallet_id: 'gcash', kind: 'allocate', amount_minor: 40000, ...live },
      { id: 'm2', stash_id: 'fund', wallet_id: 'gcash', kind: 'withdraw', amount_minor: 15000, ...live },
      { id: 'm3', stash_id: 'gone', wallet_id: 'gcash', kind: 'allocate', amount_minor: 99999, ...live },
    ],
  };
}

describe('wallet balances', () => {
  it('follow the formula in 02-schema.md section 6', () => {
    const b = walletBalances(sample());
    // cash = 100000 - 20000 - 10000 + 200000 (borrowed in) + 100000 (collection) - 50000 (repayment)
    expect(b.get('cash')).toBe(320000);
    // gcash = 50000 + 30000 + 10000 (transfer in) - 500000 (lent out)
    expect(b.get('gcash')).toBe(-410000);
    expect(b.has('old')).toBe(false);
  });

  it('stashing changes available, not balance (decision D9)', () => {
    const s = walletSummaries(sample()).find((w) => w.wallet_id === 'gcash');
    expect(s).toEqual({ wallet_id: 'gcash', balance_minor: -410000, stashed_minor: 25000, available_minor: -435000 });
  });

  it('give the same totals in any order of entries', () => {
    const base = sample();
    const reversed: LedgerInput = {
      wallets: [...base.wallets].reverse(),
      transactions: [...base.transactions].reverse(),
      loans: [...base.loans].reverse(),
      loan_entries: [...base.loan_entries].reverse(),
      stashes: [...base.stashes].reverse(),
      stash_movements: [...base.stash_movements].reverse(),
    };
    expect(walletSummaries(reversed).sort((a, b) => a.wallet_id.localeCompare(b.wallet_id))).toEqual(
      walletSummaries(base).sort((a, b) => a.wallet_id.localeCompare(b.wallet_id)),
    );
  });
});

describe('stashes and loans', () => {
  it('stash saved = allocations - withdrawals; deleted stashes are left out', () => {
    const s = stashSaved(sample());
    expect(s.get('fund')).toBe(25000);
    expect(s.has('gone')).toBe(false);
  });

  it('loan outstanding = principal + charges - payments - write-offs', () => {
    const o = loanOutstanding(sample());
    expect(o.get('lent')).toBe(500000 + 5000 - 100000);
    expect(o.get('borrowed')).toBe(200000 - 50000 - 10000);
    expect(o.get('untracked')).toBe(1000);
  });

  it('two devices adding the same-size repayment both count (worked example E5)', () => {
    const input: LedgerInput = {
      wallets: [
        { id: 'cash', opening_balance_minor: 0, ...live },
        { id: 'gcash', opening_balance_minor: 0, ...live },
      ],
      transactions: [],
      loans: [{ id: 'L', direction: 'lent', principal_minor: 500000, wallet_id: null, ...live }],
      loan_entries: [
        { id: 'pa', loan_id: 'L', kind: 'payment', amount_minor: 100000, wallet_id: 'cash', ...live },
        { id: 'pb', loan_id: 'L', kind: 'payment', amount_minor: 100000, wallet_id: 'gcash', ...live },
      ],
      stashes: [],
      stash_movements: [],
    };
    expect(loanOutstanding(input).get('L')).toBe(300000);
    expect(walletBalances(input).get('cash')).toBe(100000);
    expect(walletBalances(input).get('gcash')).toBe(100000);
  });
});
