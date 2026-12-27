// Fixes from Garp's stage 1 review (docs/reviews/garp-stage1.md), shared side.
import { describe, expect, it } from 'vitest';
import { CHILDREN, MoneyError, buildCreate, cleanMutation, isIsoTimestamp, isSafeText, newId, parseMoney, validateField } from '../src';

describe('M1: timestamps that PostgreSQL accepts', () => {
  it.each([
    '2026-02-30T00:00:00Z', // JavaScript rolls this to March 2
    '2026-04-31T10:00:00.000Z',
    '2025-02-29T00:00:00Z', // not a leap year
    '0000-01-01T00:00:00Z', // year 0 does not exist in PostgreSQL
    '2026-01-01T24:00:00Z', // JavaScript reads this as the next day
    '2026-13-01T00:00:00Z',
    '2026-01-01T23:60:00Z',
    '2026-01-01T23:59:60Z',
  ])('refuses %s', (v) => {
    expect(isIsoTimestamp(v)).toBe(false);
  });

  it.each(['2026-12-22T05:11:00.123Z', '2024-02-29T00:00:00Z', '2026-12-22T05:11:00Z', '2026-12-22T05:11:00.123456Z', '0001-01-01T00:00:00Z'])(
    'accepts %s',
    (v) => {
      expect(isIsoTimestamp(v)).toBe(true);
    },
  );
});

describe('M1: text that PostgreSQL stores unchanged', () => {
  it('isSafeText', () => {
    expect(isSafeText('Groceries 🛒 ñ ₱')).toBe(true);
    expect(isSafeText('a\u0000b')).toBe(false);
    expect(isSafeText('lone \uD800 high')).toBe(false);
    expect(isSafeText('lone \uDC00 low')).toBe(false);
    expect(isSafeText('\uDC00\uD800')).toBe(false); // wrong order
  });

  it('the contract refuses NUL and lone surrogates in names and notes', () => {
    expect(validateField('wallets', 'name', 'Cash\u0000').ok).toBe(false);
    expect(validateField('transactions', 'note', 'x\uD83D').ok).toBe(false);
    expect(validateField('loans', 'counterparty_name', 'Friend 😀').ok).toBe(true);
    const user = newId();
    const m = buildCreate('wallets', {
      id: newId(),
      user_id: user,
      name: 'Bad\u0000',
      kind: 'cash',
      currency_code: 'PHP',
      opening_balance_minor: 0,
      icon: null,
      color: null,
      sort_order: 0,
      archived_at: null,
      created_at: '2026-12-22T00:00:00.000Z',
      updated_at: '2026-12-22T00:00:00.000Z',
      deleted_at: null,
    });
    const r = cleanMutation(m, user);
    expect(r.ok).toBe(false);
  });
});

describe('N6: a comma only as a thousands separator', () => {
  it.each([
    ['1,234,567.50', 123456750],
    ['1,000', 100000],
    ['-2,000.5', -200050],
    ['₱ 12,345', 1234500],
  ])('%s', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each(['12,50', '1,2,3', '1234,567', ',500', '1,23', '1,2345', '0,500'])('refuses %s', (input) => {
    expect(() => parseMoney(input)).toThrow(MoneyError);
  });
});

describe('S2: CHILDREN is the reverse of REFERENCES', () => {
  it('lists every row that points at a parent', () => {
    const key = (xs: ReadonlyArray<{ entity: string; field: string }>) => xs.map((x) => `${x.entity}.${x.field}`).sort();
    expect(key(CHILDREN.wallets)).toEqual([
      'loan_entries.wallet_id',
      'loans.wallet_id',
      'stash_movements.wallet_id',
      'transactions.to_wallet_id',
      'transactions.wallet_id',
    ]);
    expect(key(CHILDREN.categories)).toEqual(['spending_limits.category_id', 'transactions.category_id']);
    expect(key(CHILDREN.stashes)).toEqual(['stash_movements.stash_id']);
    expect(key(CHILDREN.loans)).toEqual(['loan_entries.loan_id']);
    expect(CHILDREN.transactions).toEqual([]);
  });
});
