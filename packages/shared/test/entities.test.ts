import { describe, expect, it } from 'vitest';
import { CREATE_DEFAULTS, ENTITIES, ROW_FIELDS, newId, validateRow } from '../src';

const at = '2026-12-22T05:00:00.000Z';
const base = () => ({ id: newId(), user_id: newId(), created_at: at, updated_at: at, deleted_at: null });

function tx(extra: Record<string, unknown>) {
  return {
    ...base(),
    kind: 'expense',
    wallet_id: newId(),
    to_wallet_id: null,
    category_id: null,
    amount_minor: 10000,
    cost_minor: 0,
    occurred_on: '2026-12-22',
    note: null,
    ...extra,
  };
}

describe('transaction contract', () => {
  it('accepts an expense, an income and a transfer', () => {
    expect(validateRow('transactions', tx({})).ok).toBe(true);
    expect(validateRow('transactions', tx({ kind: 'income', category_id: newId() })).ok).toBe(true);
    expect(validateRow('transactions', tx({ kind: 'transfer', to_wallet_id: newId() })).ok).toBe(true);
  });

  it('refuses a transfer without a target, to itself, or with a category', () => {
    expect(validateRow('transactions', tx({ kind: 'transfer' })).ok).toBe(false);
    const w = newId();
    expect(validateRow('transactions', tx({ kind: 'transfer', wallet_id: w, to_wallet_id: w })).ok).toBe(false);
    expect(
      validateRow('transactions', tx({ kind: 'transfer', to_wallet_id: newId(), category_id: newId() })).ok,
    ).toBe(false);
  });

  it('refuses a target wallet on an expense', () => {
    expect(validateRow('transactions', tx({ to_wallet_id: newId() })).ok).toBe(false);
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])('refuses amount %s', (amount) => {
    expect(validateRow('transactions', tx({ amount_minor: amount })).ok).toBe(false);
  });

  it('refuses unknown fields, bad dates and upper-case ids', () => {
    expect(validateRow('transactions', tx({ extra: 1 })).ok).toBe(false);
    expect(validateRow('transactions', tx({ occurred_on: '2026-02-30' })).ok).toBe(false);
    expect(validateRow('transactions', tx({ wallet_id: newId().toUpperCase() })).ok).toBe(false);
  });

  it('explains what is wrong', () => {
    const r = validateRow('transactions', tx({ amount_minor: 0 }));
    expect(r.errors?.join(' ')).toContain('amount_minor');
  });
});

describe('loan entries and currencies', () => {
  const entry = (extra: Record<string, unknown>) => ({
    ...base(),
    loan_id: newId(),
    kind: 'payment',
    amount_minor: 100000,
    wallet_id: null,
    occurred_on: '2026-12-22',
    note: null,
    ...extra,
  });

  it('allows a wallet only on payments', () => {
    expect(validateRow('loan_entries', entry({ wallet_id: newId() })).ok).toBe(true);
    expect(validateRow('loan_entries', entry({ kind: 'charge', wallet_id: newId() })).ok).toBe(false);
    expect(validateRow('loan_entries', entry({ kind: 'writeoff' })).ok).toBe(true);
  });

  it('accepts only pesos in v1', () => {
    const wallet = {
      ...base(),
      name: 'Cash',
      kind: 'cash',
      currency_code: 'PHP',
      opening_balance_minor: -500,
      account_number: null,
      icon: null,
      color: null,
      sort_order: 0,
      archived_at: null,
    };
    expect(validateRow('wallets', wallet).ok).toBe(true);
    expect(validateRow('wallets', { ...wallet, currency_code: 'USD' }).ok).toBe(false);
  });
});

describe('field lists', () => {
  it('lists the same base fields for every table and defaults only for known fields', () => {
    for (const e of ENTITIES) {
      for (const f of ['id', 'user_id', 'created_at', 'updated_at', 'deleted_at']) {
        expect(ROW_FIELDS[e]).toContain(f);
      }
      for (const f of Object.keys(CREATE_DEFAULTS[e])) expect(ROW_FIELDS[e]).toContain(f);
    }
  });
});
