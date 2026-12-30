// Form text -> row values, and row values -> checked push mutations.
import { cleanMutation, newId } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import {
  emptyLoanForm,
  emptyTransactionForm,
  entryValues,
  loanToForm,
  loanValues,
  minorToInput,
  movementValues,
  stashValues,
  transactionToForm,
  transactionValues,
  walletValues,
} from '../src/lib/forms';
import { archiveMutation, createMutation, deleteMutation, updateMutation } from '../src/lib/mutations';
import { parseRoute } from '../src/lib/route';
import { monthRange } from '../src/lib/format';

const user = newId();
const W1 = newId();
const W2 = newId();

describe('money text', () => {
  it('minorToInput gives what a money field shows when editing', () => {
    expect(minorToInput(123450)).toBe('1234.50');
    expect(minorToInput(5)).toBe('0.05');
    expect(minorToInput(-50000)).toBe('-500.00');
    expect(minorToInput(0)).toBe('0.00');
    expect(minorToInput(null)).toBe('');
  });

  it('parses peso text the way people type it', () => {
    const r = walletValues({ name: 'Cash', kind: 'cash', opening: '₱1,234.5', color: '' });
    expect(r).toEqual({ ok: true, values: { name: 'Cash', kind: 'cash', opening_balance_minor: 123450, account_number: null, color: null } });
    expect(walletValues({ name: 'Card', kind: 'credit', opening: '-2,000', color: '' })).toMatchObject({
      values: { opening_balance_minor: -200000 },
    });
    expect(walletValues({ name: 'Empty', kind: 'cash', opening: '', color: '' })).toMatchObject({ values: { opening_balance_minor: 0 } });
  });

  it('explains bad amounts per field', () => {
    expect(walletValues({ name: ' ', kind: 'cash', opening: '12.345', color: '' })).toEqual({
      ok: false,
      errors: { name: 'Enter a name', opening: 'Use at most 2 decimal places' },
    });
    const t = transactionValues({ ...emptyTransactionForm('2026-12-22', W1), amount: '0' });
    expect(t).toEqual({ ok: false, errors: { amount: 'The amount must be more than 0' } });
    expect(transactionValues({ ...emptyTransactionForm('2026-12-22', W1), amount: 'abc' })).toMatchObject({
      errors: { amount: expect.stringContaining('Not a valid amount') },
    });
  });
});

describe('transaction form', () => {
  const base = { ...emptyTransactionForm('2026-12-22', W1), amount: '120' };

  it('expense with a category; note trimmed; empty note is null', () => {
    const cat = newId();
    expect(transactionValues({ ...base, category_id: cat, note: '  lunch ' }, () => 'expense')).toEqual({
      ok: true,
      values: {
        kind: 'expense',
        wallet_id: W1,
        to_wallet_id: null,
        category_id: cat,
        amount_minor: 12000,
        cost_minor: 0,
        occurred_on: '2026-12-22',
        note: 'lunch',
        // 2026-12-28: no title and no items
        title: null,
        items: null,
      },
    });
    expect(transactionValues(base)).toMatchObject({ values: { note: null, category_id: null } });
  });

  it('a category of the other kind is caught before sending', () => {
    expect(transactionValues({ ...base, category_id: newId() }, () => 'income')).toEqual({
      ok: false,
      errors: { category_id: 'This category is for income' },
    });
  });

  it('transfer: needs a different second wallet and never keeps a category', () => {
    expect(transactionValues({ ...base, kind: 'transfer' })).toMatchObject({ errors: { to_wallet_id: expect.any(String) } });
    expect(transactionValues({ ...base, kind: 'transfer', to_wallet_id: W1 })).toMatchObject({
      errors: { to_wallet_id: 'Pick a different wallet' },
    });
    expect(transactionValues({ ...base, kind: 'transfer', to_wallet_id: W2, category_id: newId() })).toMatchObject({
      ok: true,
      values: { to_wallet_id: W2, category_id: null },
    });
  });

  it('round-trips through transactionToForm', () => {
    const row = { kind: 'income' as const, wallet_id: W1, to_wallet_id: null, category_id: null, amount_minor: 500075, cost_minor: 125, occurred_on: '2026-12-01', note: null };
    // 2026-12-28: a row from before titles and items comes back with both null.
    expect(transactionValues(transactionToForm(row))).toEqual({ ok: true, values: { ...row, title: null, items: null } });
  });

  it('needs a wallet and a real date', () => {
    expect(transactionValues({ ...base, wallet_id: '', occurred_on: '2026-02-30' })).toMatchObject({
      errors: { wallet_id: 'Pick a wallet', occurred_on: 'Pick a date' },
    });
  });
});

describe('stash, loan and entry forms', () => {
  it('stash target and date are optional', () => {
    expect(stashValues({ name: 'Trip', target: '', target_on: '', note: '' })).toEqual({
      ok: true,
      values: { name: 'Trip', target_minor: null, target_on: null, note: null },
    });
    expect(stashValues({ name: 'Trip', target: '0', target_on: '', note: '' })).toMatchObject({ ok: false });
  });

  it('movement needs a wallet', () => {
    expect(movementValues({ stash_id: newId(), wallet_id: '', kind: 'allocate', amount: '50', occurred_on: '2026-12-22', note: '' })).toMatchObject({
      errors: { wallet_id: expect.any(String) },
    });
  });

  it('loan: due date not before the start; wallet optional', () => {
    const f = { ...emptyLoanForm('2026-12-20'), counterparty_name: 'Neighbor', principal: '5,000' };
    expect(loanValues(f)).toMatchObject({ ok: true, values: { principal_minor: 500000, wallet_id: null, due_on: null } });
    expect(loanValues({ ...f, due_on: '2026-12-01' })).toMatchObject({ errors: { due_on: expect.any(String) } });
    const row = { direction: 'borrowed' as const, counterparty_name: 'Bank', principal_minor: 100, wallet_id: W1, started_on: '2026-12-01', due_on: null, terms_note: null };
    expect(loanValues(loanToForm(row))).toEqual({ ok: true, values: row });
  });

  it('only a payment keeps a wallet', () => {
    const f = { loan_id: newId(), kind: 'charge' as const, amount: '10', wallet_id: W1, occurred_on: '2026-12-22', note: '' };
    expect(entryValues(f)).toMatchObject({ values: { wallet_id: null } });
    expect(entryValues({ ...f, kind: 'payment' })).toMatchObject({ values: { wallet_id: W1 } });
  });
});

describe('form values -> mutations (shared builders and checks)', () => {
  it('create: full row for this user, passes the shared check', () => {
    const r = walletValues({ name: 'GCash', kind: 'ewallet', opening: '100', color: '' });
    if (!r.ok) throw new Error('form');
    const built = createMutation('wallets', user, r.values, '2026-12-22T05:00:00.000Z');
    if (!built.ok) throw new Error(built.errors.join());
    expect(built.mutation).toMatchObject({ entity: 'wallets', op: 'create', expect: null, set: { user_id: user, name: 'GCash', opening_balance_minor: 10000 } });
    expect(cleanMutation(built.mutation, user).ok).toBe(true);
  });

  it('create: the shared contract catches what a form does not', () => {
    const built = createMutation('transactions', user, { kind: 'expense', wallet_id: 'not-a-uuid', amount_minor: 1, occurred_on: '2026-12-22' });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.errors[0]).toContain('wallet id');
  });

  const listRow = {
    id: newId(),
    user_id: user,
    kind: 'expense',
    wallet_id: W1,
    to_wallet_id: null,
    category_id: null,
    amount_minor: 10000,
    cost_minor: 0,
    occurred_on: '2026-12-21',
    note: 'lunch',
    created_at: '2026-12-21T01:00:00.000Z',
    updated_at: '2026-12-21T01:00:00.000Z',
    deleted_at: null,
    server_seq: 7,
  };

  it('update: only changed fields, expect = what the list showed', () => {
    const built = updateMutation('transactions', listRow, { ...listRow, amount_minor: 12000, note: 'lunch' }, '2026-12-22T05:00:00.000Z');
    if (!built || !built.ok) throw new Error('expected a mutation');
    // 2026-12-28: an amount change also sends and expects the items as they
    // were (none here): its group (FIELD_GROUPS) goes out whole.
    expect(built.mutation.set).toEqual({ amount_minor: 12000, items: null, updated_at: '2026-12-22T05:00:00.000Z' });
    expect(built.mutation.expect).toEqual({ amount_minor: 10000, items: null });
  });

  it('update: nothing changed gives null; a broken whole row is refused', () => {
    expect(updateMutation('transactions', listRow, { note: 'lunch' })).toBeNull();
    const broken = updateMutation('transactions', listRow, { kind: 'transfer' });
    expect(broken && !broken.ok).toBe(true);
  });

  it('delete and archive', () => {
    const d = deleteMutation('transactions', listRow, '2026-12-22T05:00:00.000Z');
    expect(d).toMatchObject({ op: 'delete', set: { deleted_at: '2026-12-22T05:00:00.000Z' } });
    expect(d.expect).not.toHaveProperty('server_seq');
    expect(cleanMutation(d).ok).toBe(true);
    const wallet = { id: newId(), user_id: user, name: 'Cash', kind: 'cash', currency_code: 'PHP', opening_balance_minor: 0, icon: null, color: null, sort_order: 0, archived_at: null, created_at: listRow.created_at, updated_at: listRow.created_at, deleted_at: null, balance_minor: 5 };
    const a = archiveMutation('wallets', wallet, true, '2026-12-22T05:00:00.000Z');
    expect(a?.set).toEqual({ archived_at: '2026-12-22T05:00:00.000Z', updated_at: '2026-12-22T05:00:00.000Z' });
    expect(archiveMutation('wallets', wallet, false)).toBeNull();
  });
});

describe('small helpers', () => {
  it('routes', () => {
    expect(parseRoute('')).toMatchObject({ name: 'home' }); // stage 4: Home is the start page
    expect(parseRoute('#/wallets')).toMatchObject({ name: 'wallets' });
    expect(parseRoute('#/settings')).toMatchObject({ name: 'settings' });
    expect(parseRoute('#/transactions?wallet=abc').params.get('wallet')).toBe('abc');
    expect(parseRoute('#/stashes/123')).toMatchObject({ name: 'stash', id: '123' });
    expect(parseRoute('#/loans')).toMatchObject({ name: 'loans' });
    expect(parseRoute('#/sync')).toMatchObject({ name: 'sync' });
    expect(parseRoute('#/nope')).toMatchObject({ name: 'home' });
  });

  it('month range', () => {
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange('')).toBeNull();
  });
});
