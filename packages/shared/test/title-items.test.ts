// A transaction's title and item rows (2026-12-28, SCHEMA_VERSION 4) in the
// shared code: the row rules (the items add up to the amount, none on a
// transfer), the sync rules (the amount and the items are checked together),
// the forms (Amount is the items' total), the search and the list lines.
import { describe, expect, it } from 'vitest';
import {
  ITEM_NAME_MAX,
  MAX_ITEMS,
  MAX_MINOR,
  TITLE_MAX,
  SCHEMA_VERSION,
  OLDEST_SAFE_SCHEMA_VERSION,
  TransactionRowSchema,
  buildDelete,
  buildRestore,
  buildUpdate,
  cleanMutation,
  decide,
  entryLine,
  itemsText,
  itemsTotal,
  matchesSearch,
  mFields,
  sameValue,
  validateRow,
  withGroupFields,
  withWholeGroups,
} from '../src';
import {
  addItem,
  amountShown,
  emptyTransactionForm,
  hasItems,
  itemsTotalText,
  removeItem,
  removeItemErrors,
  setItem,
  transactionKindChange,
  transactionToForm,
  transactionValues,
  type TransactionForm,
} from '../src/forms';

const at = '2026-12-28T05:00:00.000Z';
const later = '2026-12-28T06:00:00.000Z';
const W1 = '0193e000-0000-7000-8000-0000000000c1';
const W2 = '0193e000-0000-7000-8000-0000000000c2';

// The trip from the user's spreadsheet: -25 fare, -150 food, -200 entrance fee, -150 tools, -25 going home = -550.
const TRIP = [
  { name: 'fare', amount_minor: 2500 },
  { name: 'food', amount_minor: 15000 },
  { name: 'entrance fee', amount_minor: 20000 },
  { name: 'tools', amount_minor: 15000 },
  { name: 'going home', amount_minor: 2500 },
];

const row = (o: Record<string, unknown> = {}) => ({
  id: '0193e111-0000-7000-8000-0000000000e1',
  user_id: '0193e000-0000-7000-8000-00000000000a',
  created_at: at,
  updated_at: at,
  deleted_at: null,
  kind: 'expense',
  wallet_id: W1,
  to_wallet_id: null,
  category_id: null,
  amount_minor: 55000,
  cost_minor: 0,
  occurred_on: '2026-12-28',
  note: null,
  title: 'My December adventure',
  items: TRIP,
  ...o,
});

const errorsOf = (r: Record<string, unknown>) => {
  const v = validateRow('transactions', r);
  return v.ok ? [] : (v.errors ?? []);
};

describe('the row rules', () => {
  it('a title and items that add up to the amount are fine; so is neither (null or absent)', () => {
    expect(errorsOf(row())).toEqual([]);
    expect(errorsOf(row({ title: null, items: null, amount_minor: 1234 }))).toEqual([]);
    const { title: _t, items: _i, ...older } = row({ amount_minor: 1234 });
    expect(errorsOf(older)).toEqual([]);
    expect(errorsOf(row({ kind: 'income', title: 'Sold old things' }))).toEqual([]);
  });

  it('with items, the amount must be exactly their total', () => {
    expect(errorsOf(row({ amount_minor: 55001 }))).toEqual(['amount_minor: the item amounts must add up to the amount']);
    expect(errorsOf(row({ amount_minor: 40000 }))).toHaveLength(1);
    expect(itemsTotal(TRIP)).toBe(55000);
  });

  it('a transfer has no title and no items', () => {
    const transfer = { kind: 'transfer', to_wallet_id: W2, title: null, items: null };
    expect(errorsOf(row(transfer))).toEqual([]);
    expect(errorsOf(row({ ...transfer, title: 'Savings' }))).toEqual(['kind: a transfer has no title and no items']);
    expect(errorsOf(row({ ...transfer, items: TRIP }))).toContain('kind: a transfer has no title and no items');
  });

  it('title: trimmed, 1 to 100 characters; items: 1 to 50 rows of a name (1 to 100) and an amount above 0, nothing else', () => {
    expect(TransactionRowSchema.safeParse(row({ title: '  Trip  ' }))).toMatchObject({ success: true, data: { title: 'Trip' } });
    expect(errorsOf(row({ title: '' }))).not.toEqual([]);
    // The schemas take their limits from the constants (Garp's F4).
    expect([TITLE_MAX, ITEM_NAME_MAX]).toEqual([100, 100]);
    expect(errorsOf(row({ title: 'x'.repeat(TITLE_MAX + 1) }))).not.toEqual([]);
    expect(errorsOf(row({ title: 'x'.repeat(TITLE_MAX) }))).toEqual([]);
    expect(errorsOf(row({ items: [{ name: 'x'.repeat(ITEM_NAME_MAX), amount_minor: 100 }], amount_minor: 100 }))).toEqual([]);
    expect(errorsOf(row({ items: [], amount_minor: 1 }))).not.toEqual([]);
    const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ name: `item ${i}`, amount_minor: 1 }));
    expect(errorsOf(row({ items: many, amount_minor: MAX_ITEMS + 1 }))).not.toEqual([]);
    expect(errorsOf(row({ items: many.slice(0, MAX_ITEMS), amount_minor: MAX_ITEMS }))).toEqual([]);
    expect(errorsOf(row({ items: [{ name: 'fare', amount_minor: 0 }], amount_minor: 1 }))).not.toEqual([]);
    expect(errorsOf(row({ items: [{ name: 'fare', amount_minor: -100 }], amount_minor: 1 }))).not.toEqual([]);
    expect(errorsOf(row({ items: [{ name: ' ', amount_minor: 100 }], amount_minor: 100 }))).not.toEqual([]);
    expect(errorsOf(row({ items: [{ name: 'x'.repeat(101), amount_minor: 100 }], amount_minor: 100 }))).not.toEqual([]);
    expect(errorsOf(row({ items: [{ name: 'fare', amount_minor: 100, extra: 1 }], amount_minor: 100 }))).not.toEqual([]);
    expect(errorsOf(row({ items: 'fare 100', amount_minor: 100 }))).not.toEqual([]);
  });

  it('a total past the money limit never matches any amount', () => {
    const huge = [
      { name: 'a', amount_minor: MAX_MINOR },
      { name: 'b', amount_minor: 1 },
    ];
    expect(itemsTotal(huge)).toBeNull();
    expect(errorsOf(row({ items: huge, amount_minor: MAX_MINOR }))).toContain('amount_minor: the item amounts must add up to the amount');
  });

  it('the cost stays apart: not an item and not in the total', () => {
    expect(errorsOf(row({ cost_minor: 1500 }))).toEqual([]);
    expect(errorsOf(row({ cost_minor: 1500, amount_minor: 56500 }))).toHaveLength(1);
  });

  it('the app version is 4, and nothing older is served', () => {
    expect([SCHEMA_VERSION, OLDEST_SAFE_SCHEMA_VERSION]).toEqual([4, 4]);
  });
});

describe('sync: the amount and the items are checked together', () => {
  const base = row();

  it('lists compare by content (row keys in any order), and in order', () => {
    expect(sameValue('items', TRIP, TRIP.map((i) => ({ amount_minor: i.amount_minor, name: i.name })))).toBe(true);
    expect(sameValue('items', TRIP, [...TRIP].reverse())).toBe(false);
    expect(sameValue('items', TRIP, TRIP.slice(1))).toBe(false);
    expect(sameValue('items', null, undefined)).toBe(true);
    expect(sameValue('items', TRIP, null)).toBe(false);
    expect(sameValue('items', [{ name: 'a', amount_minor: 1 }], [{ name: 'a', amount_minor: 2 }])).toBe(false);
  });

  it('the group of the amount is the items, and the other way round; the title is on its own', () => {
    expect(withGroupFields('transactions', ['amount_minor'])).toEqual(['amount_minor', 'items']);
    expect(withGroupFields('transactions', ['items', 'note'])).toEqual(['items', 'note', 'amount_minor']);
    expect(withGroupFields('transactions', ['title'])).toEqual(['title']);
    expect(withGroupFields('wallets', ['name'])).toEqual(['name']);
  });

  it('an older app\'s "mine" with the amount only is made whole with no items (Garp\'s F1 corner)', () => {
    expect(withWholeGroups('transactions', { amount_minor: 12000 })).toEqual({ amount_minor: 12000, items: null });
    expect(withWholeGroups('transactions', { amount_minor: 55000, items: TRIP, note: 'x' })).toEqual({ amount_minor: 55000, items: TRIP, note: 'x' });
    expect(withWholeGroups('transactions', { note: 'x' })).toEqual({ note: 'x' });
    expect(withWholeGroups('wallets', { name: 'Cash' })).toEqual({ name: 'Cash' });
    const mine = { amount_minor: 5 };
    withWholeGroups('transactions', mine);
    expect(mine).toEqual({ amount_minor: 5 }); // a copy
  });

  it('an update sends only the real changes and expects the whole group', () => {
    const items = TRIP.slice(0, 4);
    const m = buildUpdate('transactions', base, { amount_minor: 52500, items, title: base.title }, later)!;
    expect(m.set).toEqual({ amount_minor: 52500, items, updated_at: later });
    expect(m.expect).toEqual({ amount_minor: 55000, items: TRIP });
    const title = buildUpdate('transactions', base, { title: 'Trip' }, later)!;
    expect(title.expect).toEqual({ title: 'My December adventure' });
    expect(title.set).toEqual({ title: 'Trip', updated_at: later });
    // Renaming an item changes the items only; the amount goes along as it was
    // (the pair is sent whole, Garp's F1) and both are expected.
    const renamed = buildUpdate('transactions', base, { items: TRIP.map((i, n) => (n === 0 ? { ...i, name: 'jeep fare' } : i)) }, later)!;
    expect(Object.keys(renamed.set).sort()).toEqual(['amount_minor', 'items', 'updated_at']);
    expect(renamed.set.amount_minor).toBe(55000);
    expect(renamed.expect).toEqual({ items: TRIP, amount_minor: 55000 });
    // "Restore with my changes" sends the pair whole too.
    const restored = buildRestore('transactions', { ...base, deleted_at: later }, later, { items: renamed.set.items });
    expect(Object.keys(restored.set).sort()).toEqual(['amount_minor', 'deleted_at', 'items', 'updated_at']);
    expect(restored.expect).toEqual({ deleted_at: later, items: TRIP, amount_minor: 55000 });
  });

  it('the shape check wants the whole group expected', () => {
    const m = { entity: 'transactions' as const, op: 'update' as const, id: base.id, set: { amount_minor: 100, updated_at: later } };
    expect(cleanMutation({ ...m, expect: { amount_minor: 55000 } })).toMatchObject({ ok: false, errors: ['expect: missing items'] });
    expect(cleanMutation({ ...m, expect: { amount_minor: 55000, items: null } }).ok).toBe(true);
    expect(cleanMutation({ ...m, set: { title: 'Trip', updated_at: later }, expect: { title: null } }).ok).toBe(true);
  });

  it('a delete expects the title and the items too', () => {
    const m = buildDelete('transactions', base, later);
    expect(m.expect).toMatchObject({ title: 'My December adventure', items: TRIP });
    expect(mFields('transactions')).toEqual(expect.arrayContaining(['title', 'items']));
  });

  it('two devices change the items of the same trip: the second one gets edit_edit, never a mix', () => {
    const fromA = buildUpdate('transactions', base, { amount_minor: 40000, items: TRIP.filter((i) => i.name !== 'tools') }, later)!;
    expect(decide('transactions', 'update', base, fromA.set, fromA.expect)).toEqual({ kind: 'apply', fields: ['amount_minor', 'items'] });
    const afterA = { ...base, ...fromA.set };
    const fromB = buildUpdate('transactions', base, { amount_minor: 60000, items: [...TRIP, { name: 'snack', amount_minor: 5000 }] }, later)!;
    expect(decide('transactions', 'update', afterA, fromB.set, fromB.expect)).toEqual({ kind: 'conflict', reason: 'edit_edit', fields: ['amount_minor', 'items'] });
  });

  it('an amount change that does not send the items still fails when they changed meanwhile', () => {
    // Another device turned the typed 100.00 into two items of the same total.
    const typed = row({ amount_minor: 10000, items: null, title: null });
    const split = { ...typed, items: [{ name: 'a', amount_minor: 6000 }, { name: 'b', amount_minor: 4000 }] };
    // An app from before items queued 100.00 -> 120.00 (the server fills in items: null for it).
    const old = { set: { amount_minor: 12000, updated_at: later }, expect: { amount_minor: 10000, items: null } };
    expect(decide('transactions', 'update', split, old.set, old.expect)).toEqual({ kind: 'conflict', reason: 'edit_edit', fields: ['items'] });
    // Unchanged items: applied as before.
    expect(decide('transactions', 'update', typed, old.set, old.expect)).toEqual({ kind: 'apply', fields: ['amount_minor'] });
    // A title edit elsewhere does not get in the way of an amount change.
    expect(decide('transactions', 'update', { ...typed, title: 'Groceries' }, old.set, old.expect)).toEqual({ kind: 'apply', fields: ['amount_minor'] });
  });

  it('the title behaves like the note: an edit on each device of a different field both apply; the same field clashes', () => {
    const title = buildUpdate('transactions', base, { title: 'Trip' }, later)!;
    const note = buildUpdate('transactions', base, { note: 'with friends' }, later)!;
    expect(decide('transactions', 'update', { ...base, note: 'with friends' }, title.set, title.expect)).toEqual({ kind: 'apply', fields: ['title'] });
    expect(decide('transactions', 'update', { ...base, title: 'Trip' }, note.set, note.expect)).toEqual({ kind: 'apply', fields: ['note'] });
    const other = buildUpdate('transactions', base, { title: 'Hike' }, later)!;
    expect(decide('transactions', 'update', { ...base, title: 'Trip' }, other.set, other.expect)).toMatchObject({ kind: 'conflict', fields: ['title'] });
  });
});

describe('the form: Amount is the items\' total', () => {
  const start = (o: Partial<TransactionForm> = {}): TransactionForm => ({ ...emptyTransactionForm('2026-12-28', W1), ...o });
  const tripForm = () => start({ title: ' My December adventure ', items: TRIP.map((i) => ({ name: i.name, amount: String(i.amount_minor / 100) })) });

  it('with items, the amount saved is their total (what was typed in Amount is not used)', () => {
    const r = transactionValues({ ...tripForm(), amount: '1' });
    expect(r).toMatchObject({ ok: true, values: { amount_minor: 55000, items: TRIP, title: 'My December adventure' } });
    expect(validateRow('transactions', { ...row(), ...(r.ok ? r.values : {}) }).ok).toBe(true);
  });

  it('Amount shows the total and is not typed while there are items; removing the last keeps the total in it', () => {
    let f = tripForm();
    expect(hasItems(f)).toBe(true);
    expect(amountShown(f)).toBe('550.00');
    f = setItem(f, 1, { amount: '160' });
    expect(amountShown(f)).toBe('560.00');
    for (let i = 4; i > 0; i--) f = removeItem(f, i);
    expect(f.items).toEqual([{ name: 'fare', amount: '25' }]);
    expect(amountShown(f)).toBe('25.00');
    f = removeItem(f, 0);
    expect(hasItems(f)).toBe(false);
    expect([f.amount, amountShown(f)]).toEqual(['25.00', '25.00']);
    expect(transactionValues(f)).toMatchObject({ ok: true, values: { amount_minor: 2500, items: null } });
  });

  it('the total counts only rows whose amount reads; Save marks the rest', () => {
    expect(itemsTotalText([{ name: 'a', amount: '10' }, { name: 'b', amount: 'abc' }, { name: 'c', amount: '' }])).toBe('10.00');
    expect(itemsTotalText([{ name: 'a', amount: '' }])).toBe('');
  });

  it('a clear message on each wrong row, or on the whole list', () => {
    const r = transactionValues(start({ items: [{ name: '', amount: '25' }, { name: 'food', amount: 'abc' }, { name: 'fare', amount: '-25' }, { name: 'tip', amount: '0' }, { name: 'x'.repeat(101), amount: '5' }] }));
    expect(r.ok).toBe(false);
    const errors = r.ok ? {} : r.errors;
    expect(errors['items.0.name']).toBe('Enter what it was for');
    expect(errors['items.1.amount']).toMatch(/Not a valid amount/);
    expect(errors['items.2.amount']).toBe('No minus sign: Expense or Income decides it');
    expect(errors['items.3.amount']).toBe('The amount must be more than 0');
    expect(errors['items.4.name']).toBe('At most 100 characters');
    expect(errors.amount).toBeUndefined(); // Amount is not typed while there are items
    const many = start({ items: Array.from({ length: MAX_ITEMS + 1 }, () => ({ name: 'a', amount: '1' })) });
    expect(transactionValues(many)).toMatchObject({ ok: false, errors: { items: `At most ${MAX_ITEMS} items` } });
    const huge = start({ items: [{ name: 'a', amount: '90,071,992,547,409.91' }, { name: 'b', amount: '1' }] });
    expect(transactionValues(huge)).toMatchObject({ ok: false, errors: { items: 'The items add up to too much' } });
  });

  it('the title is trimmed, empty means none, at most 100 characters', () => {
    expect(transactionValues(start({ amount: '5', title: '   ' }))).toMatchObject({ ok: true, values: { title: null } });
    expect(transactionValues(start({ amount: '5', title: 'x'.repeat(101) }))).toMatchObject({ ok: false, errors: { title: 'At most 100 characters' } });
  });

  it('+ Add item adds an empty row, at most 50', () => {
    let f = start();
    f = addItem(f);
    expect(f.items).toEqual([{ name: '', amount: '' }]);
    const full = start({ items: Array.from({ length: MAX_ITEMS }, () => ({ name: 'a', amount: '1' })) });
    expect(addItem(full)).toBe(full);
  });

  it('picking Transfer clears the title and the items (Amount keeps their total); Income keeps them', () => {
    const f = tripForm();
    const transfer = transactionKindChange(f, 'transfer');
    expect(transfer).toMatchObject({ kind: 'transfer', title: '', items: [], amount: '550.00' });
    expect(transactionValues({ ...transfer, to_wallet_id: W2 })).toMatchObject({ ok: true, values: { title: null, items: null, amount_minor: 55000 } });
    expect(transactionKindChange(f, 'income')).toMatchObject({ kind: 'income', items: f.items, title: f.title });
    // A transfer form never sends a title or items, even if some were left in it.
    expect(transactionValues({ ...f, kind: 'transfer', to_wallet_id: W2, amount: '5' })).toMatchObject({ ok: true, values: { title: null, items: null, amount_minor: 500 } });
  });

  it('an entry opens with its title and items; an older one opens as before, its note in Note', () => {
    const f = transactionToForm({ ...row(), kind: 'expense' });
    expect(f.title).toBe('My December adventure');
    expect(f.items![2]).toEqual({ name: 'entrance fee', amount: '200.00' });
    expect(transactionValues(f)).toMatchObject({ ok: true, values: { amount_minor: 55000, items: TRIP } });
    const older = transactionToForm({ kind: 'expense', wallet_id: W1, to_wallet_id: null, category_id: null, amount_minor: 1000, occurred_on: '2026-12-01', note: 'lunch' });
    expect([older.note, older.title, older.items]).toEqual(['lunch', '', []]);
    // Items that are not a list (defensive) open as no rows instead of failing.
    expect(transactionToForm({ ...row(), kind: 'expense', items: 'fare 25' as never }).items).toEqual([]);
  });

  it('removing an item row takes its messages with it; the later rows\' move up with them (Garp N1)', () => {
    const errors = {
      title: 'At most 100 characters',
      items: 'The items add up to too much',
      'items.0.name': 'Enter what it was for',
      'items.1.amount': 'The amount must be more than 0',
      'items.2.name': 'At most 100 characters',
    };
    expect(removeItemErrors(errors, 0)).toEqual({ title: errors.title, 'items.0.amount': errors['items.1.amount'], 'items.1.name': errors['items.2.name'] });
    expect(removeItemErrors(errors, 1)).toEqual({ title: errors.title, 'items.0.name': errors['items.0.name'], 'items.1.name': errors['items.2.name'] });
    expect(Object.keys(errors)).toHaveLength(5); // a copy: the screen's old messages are not changed
    // Save with item 1's name empty, then remove item 1: no message under the row that moved up.
    let f = start({ items: [{ name: '', amount: '25' }, { name: 'food', amount: '150' }] });
    const saved = transactionValues(f);
    if (saved.ok) throw new Error('expected messages');
    expect(saved.errors['items.0.name']).toBe('Enter what it was for');
    f = removeItem(f, 0);
    expect(removeItemErrors(saved.errors, 0)).toEqual({});
    expect(transactionValues(f).ok).toBe(true);
  });
});

describe('search: titles, item names and item amounts', () => {
  const t = {
    kind: 'expense',
    amount_minor: 55000,
    cost_minor: 0,
    occurred_on: '2026-12-28',
    note: 'with friends',
    title: 'My December adventure',
    items: [...TRIP.slice(0, 4), { name: 'going home', amount_minor: 2345 }].map((i, n) => (n === 0 ? { ...i, amount_minor: 2655 } : i)),
  };

  it('finds the title, an item name and an item amount in the usual formats', () => {
    for (const q of ['adventure', 'my december', 'entrance', 'going home', 'tools', '23.45', '₱23.45', '26.55', '200', '200.00', '₱200.00']) {
      expect(matchesSearch(t, q), q).toBe(true);
    }
    expect(matchesSearch(t, 'snack')).toBe(false);
    expect(matchesSearch({ ...t, items: null, title: null }, 'adventure')).toBe(false);
    expect(matchesSearch({ ...t, items: null }, '23.45')).toBe(false);
  });

  it('still finds what it found before: the note, the amount, the category and the wallet', () => {
    for (const q of ['friends', '550', '550.00', 'food', 'cash']) expect(matchesSearch(t, q, { category: 'Food', wallet: 'Cash' }), q).toBe(true);
  });
});

describe('the list lines (web and phone)', () => {
  const names = { wallet: 'Cash', category: 'Travel' };

  it('the title on top; the category goes to the small line with the wallet, "N items", the cost and the note', () => {
    expect(entryLine({ kind: 'expense', title: 'My December adventure', items: TRIP, cost_minor: 1500, note: 'with friends' }, names)).toEqual({
      title: 'My December adventure',
      details: ['Cash', 'Travel', '5 items', 'cost ₱15.00', 'with friends'],
    });
  });

  it('without a title: the category on top, not repeated below', () => {
    expect(entryLine({ kind: 'expense', title: null, items: null, cost_minor: 0, note: 'lunch' }, names)).toEqual({ title: 'Travel', details: ['Cash', 'lunch'] });
  });

  it('without either: Expense or Income; one item says "1 item"', () => {
    expect(entryLine({ kind: 'income', items: [TRIP[0]!] }, { wallet: 'Cash' })).toEqual({ title: 'Income', details: ['Cash', '1 item'] });
    expect(entryLine({ kind: 'expense', title: '' }, {})).toEqual({ title: 'Expense', details: [] });
  });

  it('items in Sync issues read as words', () => {
    expect(itemsText(TRIP.slice(0, 2))).toBe('fare ₱25.00, food ₱150.00');
    expect(itemsText('broken')).toBe('broken');
    // No rows never reads as the word "null" (Garp's note).
    expect([itemsText(null), itemsText(undefined), itemsText([])]).toEqual(['(empty)', '(empty)', '(empty)']);
  });
});
