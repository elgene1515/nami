// A transaction's title and item rows on the web (2026-12-28, SCHEMA_VERSION
// 4): the form's values become valid mutations, and the Transactions rows,
// the entry sheet, Sync issues and styles.css are checked in the source (no
// browser here; the rules themselves are tested in packages/shared). "Keep
// this browser's" after an amount and items clash runs against the API.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { newId, nowIso, type ServerRow } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { NamiApi } from '../src/api/client';
import { SessionStore, memoryStore } from '../src/api/session';
import { ConflictStore, keepMine, resolveKeepMine, type WebConflict } from '../src/lib/conflicts';
import { emptyTransactionForm, transactionToForm, transactionValues } from '../src/lib/forms';
import { createMutation, updateMutation } from '../src/lib/mutations';
import { save } from '../src/lib/save';

const user = newId();
const W1 = newId();
const TRIP = [
  { name: 'fare', amount_minor: 2500 },
  { name: 'food', amount_minor: 15000 },
  { name: 'entrance fee', amount_minor: 20000 },
  { name: 'tools', amount_minor: 15000 },
  { name: 'going home', amount_minor: 2500 },
];

describe('the form to mutations', () => {
  it('a new trip: one create with the title, the items and their total', () => {
    const r = transactionValues({
      ...emptyTransactionForm('2026-12-28', W1),
      title: 'My December adventure',
      items: TRIP.map((i) => ({ name: i.name, amount: String(i.amount_minor / 100) })),
    });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const built = createMutation('transactions', user, r.values, '2026-12-28T05:00:00.000Z');
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.mutation.set).toMatchObject({ amount_minor: 55000, title: 'My December adventure', items: TRIP });
  });

  it('removing an item from a saved trip: the amount and the items change together, expecting both', () => {
    const listRow = {
      id: newId(),
      user_id: user,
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
      created_at: '2026-12-28T01:00:00.000Z',
      updated_at: '2026-12-28T01:00:00.000Z',
      deleted_at: null,
      server_seq: 7,
    };
    const form = transactionToForm(listRow as Parameters<typeof transactionToForm>[0]);
    const r = transactionValues({ ...form, items: form.items!.filter((i) => i.name !== 'tools') });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const built = updateMutation('transactions', listRow, r.values, '2026-12-28T05:00:00.000Z');
    if (!built || !built.ok) throw new Error('expected a mutation');
    expect(built.mutation.set).toEqual({ amount_minor: 40000, items: TRIP.filter((i) => i.name !== 'tools'), updated_at: '2026-12-28T05:00:00.000Z' });
    expect(built.mutation.expect).toEqual({ amount_minor: 55000, items: TRIP });
  });
});

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const tx = code('screens/Transactions.tsx');
const fn = (name: string) => new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`).exec(tx)![0];

describe('the Transactions rows', () => {
  it('the title on top, else the category, else Expense or Income; the small line from the shared entryLine', () => {
    const text = fn('txRowText');
    expect(text).toContain('const line = entryLine(t, {');
    expect(text).toContain("return { top: line.title, small: line.details.join(' · ') };");
    // Transfers keep their lines.
    expect(text).toContain("top: `${h.walletName.get(t.wallet_id) ?? 'Wallet'} → ${h.walletName.get(t.to_wallet_id ?? '') ?? 'Wallet'}`");
    expect(text).toContain("small: `Transfer${t.cost_minor > 0 ? ` · cost ${peso(t.cost_minor)}` : ''}${t.note ? ` · ${t.note}` : ''}`");
    const row = fn('TxRow');
    expect(row).toContain('const { top, small } = txRowText(h, t);');
    expect(row).toContain('<small className="muted">{small}</small>');
  });

  it('the search box says titles and items are searched', () => {
    expect(tx).toContain('placeholder="Search title, item, note, amount, cost, date, category or wallet"');
  });
});

describe('the entry sheet', () => {
  const sheet = fn('TransactionSheet');

  it('Title near the top and the items, for expense and income only', () => {
    expect(sheet).toContain('<Field label="Title (optional)" error={errors.title}>');
    expect(sheet.indexOf('label="Title (optional)"')).toBeLessThan(sheet.indexOf('label="Amount (₱)"'));
    expect(sheet.match(/\{transfer \? null : \(/g)).toHaveLength(2);
    expect(sheet).toContain('<fieldset className="items">');
    expect(sheet).toContain('<legend>Items (optional)</legend>');
    expect(sheet).toContain('aria-label={`Remove item ${i + 1}`}');
    expect(sheet).toContain('disabled={items.length >= MAX_ITEMS}');
    expect(sheet).toContain('+ Add item');
    expect(sheet).toContain('error={errors[`items.${i}.name`]}');
    expect(sheet).toContain('error={errors[`items.${i}.amount`]}');
    expect(sheet).toContain('{errors.items ? <div className="field-error">{errors.items}</div> : null}');
    // Remove takes the row's messages with it (Garp N1), as on the phone.
    expect(sheet).toContain('onClick={() => removeRow(i)}');
    expect(sheet).toMatch(/const removeRow = \(i: number\) => \{\s*setForm\(\(f\) => removeItem\(f, i\)\);\s*setErrors\(\(e\) => removeItemErrors\(e, i\)\);\s*\};/);
  });

  it('Amount shows the items\' total and is not typed while there are items', () => {
    expect(sheet).toContain('<Field label="Amount (₱)" error={errors.amount} hint={withItems ? ITEMS_TOTAL_HINT : undefined}>');
    expect(sheet).toMatch(/value=\{amountShown\(form\)\}\s+readOnly=\{withItems\}/);
    // The keyboard lands on Amount only when it can be typed (self-check).
    expect(sheet).toContain('autoFocus={!withItems}');
  });

  it('the title and item-name inputs take their length from the shared limits', () => {
    expect(sheet).toContain('maxLength={TITLE_MAX}');
    expect(sheet).toContain('maxLength={ITEM_NAME_MAX}');
    expect(sheet).not.toContain('maxLength={100}');
  });

  it('picking Transfer clears the title and the items, as the category', () => {
    expect(sheet).toContain("onChange={(k) => setForm((f) => ({ ...transactionKindChange(f, k), category_id: kindOf(f.category_id) === k ? f.category_id : '' }))}");
  });

  it('the item rows and a value that is not typed have their styles', () => {
    const css = code('styles.css');
    expect(css).toMatch(/input\[readonly\] \{\s*background: var\(--panel-2\);\s*\}/);
    expect(css).toMatch(/fieldset\.items \{\s*border: 0;\s*padding: 0;/);
    expect(css).toMatch(/\.item-row \{\s*display: grid;\s*grid-template-columns: minmax\(0, 3fr\) minmax\(0, 2fr\) auto;/);
  });
});

describe('Sync issues', () => {
  it('shows items in words and names a transaction by its title', () => {
    const issues = code('screens/SyncIssues.tsx');
    expect(issues).toContain("if (field === 'items') return itemsText(value);");
    expect(issues).toContain('s.name ?? s.counterparty_name ?? s.title ?? s.note');
  });
});

// "Keep this browser's" after the amount and the items clashed (Garp's F1).
// Against the real API in-process (in-memory PGlite, no port).
describe('Keep this browser\'s after an amount and items clash', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startTestServer();
  });
  afterAll(async () => {
    await server.close();
  });

  let n = 0;
  async function browser(email: string) {
    const session = new SessionStore(memoryStore());
    const api = new NamiApi({ baseUrl: 'http://127.0.0.1:8787', session, fetch: (url, init) => Promise.resolve(server.app.request(url, init)) });
    const s = await api.devLogin(email);
    return { api, user: s.user, conflicts: new ConflictStore(memoryStore(), s.user.id) };
  }
  type B = Awaited<ReturnType<typeof browser>>;

  /** One user in two browsers, an expense of 100.00 without items, and the row as both list it. */
  async function plainPair() {
    const email = `title-items-web-${++n}@nami.local`;
    const a = await browser(email);
    const b = await browser(email);
    const wallet = createMutation('wallets', a.user.id, { name: 'Cash', kind: 'cash', currency_code: 'PHP', opening_balance_minor: 100000, icon: null, color: null, sort_order: 0, archived_at: null });
    if (!wallet.ok) throw new Error(wallet.errors.join());
    const t = createMutation('transactions', a.user.id, { kind: 'expense', wallet_id: wallet.mutation.id, to_wallet_id: null, category_id: null, amount_minor: 10000, occurred_on: '2026-12-28', note: null });
    if (!t.ok) throw new Error(t.errors.join());
    expect((await save(a.api, a.conflicts, [wallet.mutation, t.mutation])).kind).toBe('saved');
    const listed = await rowOf(a, t.mutation.id);
    return { a, b, id: t.mutation.id, listed };
  }
  const rowOf = async (b: B, id: string) => (await b.api.transactions()).find((r) => r.id === id)!;
  async function change(b: B, before: Awaited<ReturnType<typeof rowOf>>, values: Record<string, unknown>) {
    const built = updateMutation('transactions', before, { ...before, ...values });
    if (!built || !built.ok) throw new Error('expected a mutation');
    return save(b.api, b.conflicts, [built.mutation]);
  }
  const SPLIT = [
    { name: 'rice', amount_minor: 6000 },
    { name: 'eggs', amount_minor: 4000 },
  ];

  it('my amount change met items added elsewhere: the issue holds my pair, and keeping it saves my amount without items', async () => {
    const { a, b, id, listed } = await plainPair();
    expect((await change(b, listed, { items: SPLIT })).kind).toBe('saved');
    expect((await change(a, listed, { amount_minor: 12000 })).kind).not.toBe('saved');
    const [c] = a.conflicts.list();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['items'], mine: { amount_minor: 12000, items: null } });
    expect(await keepMine((m) => a.api.push(m), a.conflicts, c!, nowIso())).toEqual({ kind: 'done' });
    expect(await rowOf(b, id)).toMatchObject({ amount_minor: 12000, items: null });
    expect(a.conflicts.list()).toHaveLength(0);
  });

  it('my items met an amount change elsewhere: keeping mine saves my items and their total', async () => {
    const { a, b, id, listed } = await plainPair();
    expect((await change(b, listed, { amount_minor: 15000 })).kind).toBe('saved');
    expect((await change(a, listed, { items: SPLIT })).kind).not.toBe('saved');
    const [c] = a.conflicts.list();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['amount_minor'], mine: { amount_minor: 10000, items: SPLIT } });
    expect(await keepMine((m) => a.api.push(m), a.conflicts, c!, nowIso())).toEqual({ kind: 'done' });
    expect(await rowOf(b, id)).toMatchObject({ amount_minor: 10000, items: SPLIT });
  });

  it('an issue the page before items saved in the browser (the amount only): keeping it saves my amount without items (Garp\'s F1 corner)', async () => {
    const { a, b, id } = await plainPair();
    const before = await rowOf(b, id);
    expect((await change(b, before, { items: SPLIT })).kind).toBe('saved');
    const server = (await rowOf(b, id)) as unknown as ServerRow;
    // As the older page stored it in localStorage: "mine" has the amount only.
    const old: WebConflict = { key: newId(), entity: 'transactions', row_id: id, reason: 'edit_edit', fields: ['items'], mine: { amount_minor: 12000 }, server, at: nowIso() };
    const storage = memoryStore();
    storage.setItem(new ConflictStore(storage, a.user.id).storageKey, JSON.stringify([old]));
    const store = new ConflictStore(storage, a.user.id);
    const [c] = store.list();
    expect(c?.mine).toEqual({ amount_minor: 12000 });
    expect(resolveKeepMine(c!, nowIso())).toMatchObject({ set: { amount_minor: 12000, items: null }, expect: { amount_minor: 10000, items: SPLIT } });
    // "Restore with my changes" makes the pair whole the same way.
    const deleted = { ...server, deleted_at: nowIso() } as ServerRow;
    expect(resolveKeepMine({ ...c!, reason: 'edit_deleted', server: deleted }, nowIso())).toMatchObject({ set: { deleted_at: null, amount_minor: 12000, items: null } });
    expect(await keepMine((m) => a.api.push(m), store, c!, nowIso())).toEqual({ kind: 'done' });
    expect(await rowOf(b, id)).toMatchObject({ amount_minor: 12000, items: null });
    expect(store.list()).toHaveLength(0);
  });
});
