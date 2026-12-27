// The web app's client, forms and conflict handling against the real API,
// called in-process (app.request) on an in-memory PGlite. No port, no disk.
import { DEFAULT_CATEGORIES, MAX_BATCH } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { NamiApi } from '../src/api/client';
import { SessionStore, memoryStore } from '../src/api/session';
import type { Transaction } from '../src/api/types';
import { ConflictStore, keepMine } from '../src/lib/conflicts';
import { loanValues, stashValues, transactionValues, walletValues, movementValues, entryValues, emptyLoanForm } from '../src/lib/forms';
import { createMutation, deleteMutation, updateMutation } from '../src/lib/mutations';
import { save } from '../src/lib/save';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
/** A browser: its own localStorage, signed in as `email`. */
async function browser(email = `web${++n}@nami.local`) {
  const store = memoryStore();
  const session = new SessionStore(store);
  const api = new NamiApi({ baseUrl: 'http://127.0.0.1:8787', session, fetch: (url, init) => Promise.resolve(server.app.request(url, init)) });
  const s = await api.devLogin(email);
  return { api, session, user: s.user, conflicts: new ConflictStore(store, s.user.id) };
}

type Browser = Awaited<ReturnType<typeof browser>>;

function must<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
}

async function add(b: Browser, entity: Parameters<typeof createMutation>[0], values: Record<string, unknown>) {
  const built = must(createMutation(entity, b.user.id, values));
  const out = await save(b.api, b.conflicts, [built.mutation]);
  expect(out.kind, JSON.stringify(out)).toBe('saved');
  return built.mutation.id;
}

describe('web app against the real API', () => {
  it('signs in and sees the default categories', async () => {
    const b = await browser();
    expect(b.session.load()?.datasetId).toBe(server.datasetId);
    expect(await b.api.categories()).toHaveLength(DEFAULT_CATEGORIES.length);
    expect((await b.api.categories('income')).every((c) => c.kind === 'income')).toBe(true);
  });

  it('wallets, transactions, stashes and loans from forms give the right totals', async () => {
    const b = await browser();
    const cash = await add(b, 'wallets', must(walletValues({ name: 'Cash', kind: 'cash', opening: '1,000', color: '' })).values);
    const bank = await add(b, 'wallets', must(walletValues({ name: 'Bank', kind: 'bank', opening: '', color: '' })).values);
    const food = (await b.api.categories('expense'))[0]!;
    const tx = (form: Parameters<typeof transactionValues>[0]) => must(transactionValues(form, () => food.kind)).values;
    const base = { wallet_id: cash, to_wallet_id: '', category_id: '', occurred_on: '2026-12-22', note: '' };
    await add(b, 'transactions', tx({ ...base, kind: 'expense', amount: '150.25', category_id: food.id }));
    await add(b, 'transactions', tx({ ...base, kind: 'income', amount: '500' }));
    await add(b, 'transactions', tx({ ...base, kind: 'transfer', amount: '200', to_wallet_id: bank }));

    const stash = await add(b, 'stashes', must(stashValues({ name: 'Trip', target: '1,000', target_on: '', note: '' })).values);
    await add(b, 'stash_movements', must(movementValues({ stash_id: stash, wallet_id: cash, kind: 'allocate', amount: '300', occurred_on: '2026-12-22', note: '' })).values);

    const loan = await add(b, 'loans', must(loanValues({ ...emptyLoanForm('2026-12-20'), counterparty_name: 'Neighbor', principal: '250', wallet_id: cash })).values);
    await add(b, 'loan_entries', must(entryValues({ loan_id: loan, kind: 'payment', amount: '100', wallet_id: bank, occurred_on: '2026-12-22', note: '' })).values);

    const wallets = new Map((await b.api.wallets()).map((w) => [w.name, w]));
    // Cash: 1000 - 150.25 + 500 - 200 (transfer) - 250 (lent) = 899.75; 300 stashed.
    expect(wallets.get('Cash')).toMatchObject({ balance_minor: 89975, stashed_minor: 30000, available_minor: 59975 });
    // Bank: 200 (transfer in) + 100 (collection) = 300.
    expect(wallets.get('Bank')).toMatchObject({ balance_minor: 30000, stashed_minor: 0 });
    expect((await b.api.stashes())[0]).toMatchObject({ saved_minor: 30000, target_minor: 100000 });
    expect((await b.api.loans())[0]).toMatchObject({ outstanding_minor: 15000, settled: false });
    expect(await b.api.loanEntries(loan)).toHaveLength(1);
    expect(await b.api.stashMovements(stash)).toHaveLength(1);
    expect(await b.api.transactions({ wallet_id: bank })).toHaveLength(1);
  });

  it('a rule the form cannot see comes back as a readable rejection', async () => {
    const b = await browser();
    const cash = await add(b, 'wallets', must(walletValues({ name: 'Cash', kind: 'cash', opening: '', color: '' })).values);
    const salary = (await b.api.categories('income'))[0]!;
    const built = must(createMutation('transactions', b.user.id, { kind: 'expense', wallet_id: cash, to_wallet_id: null, category_id: salary.id, amount_minor: 100, occurred_on: '2026-12-22', note: null }));
    const out = await save(b.api, b.conflicts, [built.mutation]);
    expect(out).toMatchObject({ kind: 'rejected', message: expect.stringContaining(salary.name) });
  });

  it('two browsers edit the same amount: conflict kept, then "Keep this browser\'s" applies', async () => {
    const email = `shared${++n}@nami.local`;
    const a = await browser(email);
    const b = await browser(email);
    const cash = await add(a, 'wallets', must(walletValues({ name: 'Cash', kind: 'cash', opening: '1000', color: '' })).values);
    await add(a, 'transactions', { kind: 'expense', wallet_id: cash, to_wallet_id: null, category_id: null, amount_minor: 10000, occurred_on: '2026-12-21', note: 'lunch' });
    const [seenByA] = await a.api.transactions();
    const [seenByB] = await b.api.transactions();

    // A saves 130.00 first.
    const fromA = must(updateMutation('transactions', seenByA!, { amount_minor: 13000 })!);
    expect((await save(a.api, a.conflicts, [fromA.mutation])).kind).toBe('saved');
    // B, still showing 100.00, saves 120.00: a conflict, nothing written.
    const fromB = must(updateMutation('transactions', seenByB!, { amount_minor: 12000 })!);
    const out = await save(b.api, b.conflicts, [fromB.mutation]);
    expect(out.kind).toBe('conflict');
    const [c] = b.conflicts.list();
    expect(c).toMatchObject({ entity: 'transactions', reason: 'edit_edit', fields: ['amount_minor'], mine: { amount_minor: 12000 } });
    expect(c!.server!.amount_minor).toBe(13000);
    expect(((await a.api.transactions())[0] as Transaction).amount_minor).toBe(13000);

    // B chooses its own value.
    const r = await keepMine((m) => b.api.push(m), b.conflicts, c!, new Date().toISOString());
    expect(r.kind).toBe('done');
    expect(b.conflicts.list()).toHaveLength(0);
    expect(((await a.api.transactions())[0] as Transaction).amount_minor).toBe(12000);
  });

  it('delete against an edit: "Delete anyway" deletes', async () => {
    const email = `shared${++n}@nami.local`;
    const a = await browser(email);
    const b = await browser(email);
    const cash = await add(a, 'wallets', must(walletValues({ name: 'Cash', kind: 'cash', opening: '', color: '' })).values);
    await add(a, 'transactions', { kind: 'expense', wallet_id: cash, to_wallet_id: null, category_id: null, amount_minor: 500, occurred_on: '2026-12-21', note: null });
    const [row] = await b.api.transactions();
    expect((await save(a.api, a.conflicts, [must(updateMutation('transactions', row!, { amount_minor: 700 })!).mutation])).kind).toBe('saved');
    const out = await save(b.api, b.conflicts, [deleteMutation('transactions', row!)]);
    expect(out.kind).toBe('conflict');
    const [c] = b.conflicts.list();
    expect(c!.reason).toBe('delete_edited');
    expect((await keepMine((m) => b.api.push(m), b.conflicts, c!, new Date().toISOString())).kind).toBe('done');
    expect(await a.api.transactions()).toHaveLength(0);
  });

  it('deleting a loan that got an entry on another device: has_children, then "Archive it instead"', async () => {
    const email = `shared${++n}@nami.local`;
    const a = await browser(email);
    const b = await browser(email);
    const loan = await add(a, 'loans', must(loanValues({ ...emptyLoanForm('2026-12-20'), counterparty_name: 'Friend', principal: '50' })).values);
    const [seenByA] = await a.api.loans();
    const entriesSeenByA = await a.api.loanEntries(loan); // none yet
    await add(b, 'loan_entries', { loan_id: loan, kind: 'charge', amount_minor: 500, wallet_id: null, occurred_on: '2026-12-21', note: null });

    // Browser A deletes the loan with the entries it knows about (none).
    expect(entriesSeenByA).toHaveLength(0);
    const out = await save(a.api, a.conflicts, [deleteMutation('loans', seenByA!)]);
    expect(out).toMatchObject({ kind: 'conflict', message: expect.stringContaining('still has entries') });
    const [c] = a.conflicts.list();
    expect(c).toMatchObject({ reason: 'has_children', message: expect.stringContaining('1 loan entry') });
    expect(await a.api.loans()).toHaveLength(1);

    expect((await keepMine((m) => a.api.push(m), a.conflicts, c!, new Date().toISOString())).kind).toBe('done');
    const [after] = await a.api.loans();
    expect(after!.archived_at).not.toBeNull();
    expect(after!.outstanding_minor).toBe(5500);
  });

  it('a loan with more entries than one push holds: entries first (in parts), then the loan', async () => {
    const b = await browser();
    const loan = await add(b, 'loans', must(loanValues({ ...emptyLoanForm('2026-12-20'), counterparty_name: 'Friend', principal: '50' })).values);
    const charges = Array.from({ length: MAX_BATCH + 5 }, () =>
      must(createMutation('loan_entries', b.user.id, { loan_id: loan, kind: 'charge', amount_minor: 1, wallet_id: null, occurred_on: '2026-12-21', note: null })).mutation,
    );
    expect((await save(b.api, b.conflicts, charges)).kind).toBe('saved');
    const [l] = await b.api.loans();
    expect(l!.outstanding_minor).toBe(5000 + MAX_BATCH + 5);
    const entries = await b.api.loanEntries(loan);
    expect(entries).toHaveLength(MAX_BATCH + 5);
    // The same two steps as the Delete button of the loan sheet.
    expect((await save(b.api, b.conflicts, entries.map((e) => deleteMutation('loan_entries', e)))).kind).toBe('saved');
    expect((await save(b.api, b.conflicts, [deleteMutation('loans', l!)])).kind).toBe('saved');
    expect(await b.api.loans()).toHaveLength(0);
  });
});
