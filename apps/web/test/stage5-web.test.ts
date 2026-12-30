// Stage 5 on the web: History pages of 50 (filters, search and totals over
// every match), reading every match page by page from the API, spending
// limits, deleting a stash with its movements and a category with its limits,
// and the "reload the page" answer when the page is older than the API.
// Against the real API in-process (in-memory PGlite, no port).
import { SCHEMA_VERSION, matchesSearch, newId } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { ApiRequestError, NamiApi } from '../src/api/client';
import { SessionStore, memoryStore } from '../src/api/session';
import { deleteCategory } from '../src/lib/categoryDelete';
import { ConflictStore } from '../src/lib/conflicts';
import { createMutation } from '../src/lib/mutations';
import { PAGE_SIZE, byDay, historyTotals, pageOf } from '../src/lib/paging';
import { save } from '../src/lib/save';
import { deleteStash, stashDeleteQuestion } from '../src/lib/stashDelete';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
async function browser(email = `web5-${++n}@nami.local`) {
  const session = new SessionStore(memoryStore());
  const api = new NamiApi({ baseUrl: 'http://127.0.0.1:8787', session, fetch: (url, init) => Promise.resolve(server.app.request(url, init)) });
  const s = await api.devLogin(email);
  return { api, user: s.user, conflicts: new ConflictStore(memoryStore(), s.user.id) };
}
type B = Awaited<ReturnType<typeof browser>>;

async function add(b: B, entity: Parameters<typeof createMutation>[0], values: Record<string, unknown>) {
  const built = createMutation(entity, b.user.id, values);
  if (!built.ok) throw new Error(built.errors.join());
  expect((await save(b.api, b.conflicts, [built.mutation])).kind).toBe('saved');
  return built.mutation.id;
}

const wallet = (name: string, opening: number) => ({ name, kind: 'cash', currency_code: 'PHP', opening_balance_minor: opening, icon: null, color: null, sort_order: 0, archived_at: null });
const tx = (walletId: string, o: Record<string, unknown>) => ({
  kind: 'expense',
  wallet_id: walletId,
  to_wallet_id: null,
  category_id: null,
  amount_minor: 1000,
  occurred_on: '2026-12-23',
  note: null,
  ...o,
});

describe('History pages', () => {
  const rows = Array.from({ length: 123 }, (_, i) => ({ id: String(i), occurred_on: `2026-12-${String(1 + Math.floor(i / 5)).padStart(2, '0')}` }));

  it('pages of 50: "Page x of y", the rows shown, and a page out of range shows the nearest', () => {
    expect(PAGE_SIZE).toBe(50);
    expect(pageOf(rows, 1)).toMatchObject({ page: 1, pages: 3, first: 1, last: 50, total: 123 });
    const last = pageOf(rows, 3);
    expect([last.first, last.last, last.rows.length]).toEqual([101, 123, 23]);
    expect(pageOf(rows, 9).page).toBe(3);
    expect(pageOf(rows, 0).page).toBe(1);
    expect(pageOf(rows, Number.NaN).page).toBe(1);
    expect(pageOf([], 1)).toMatchObject({ page: 1, pages: 1, first: 0, last: 0, total: 0, rows: [] });
  });

  it('totals: with a wallet picked, only the costs that wallet paid (a transfer into it is listed, its cost is the other wallet\'s)', () => {
    const A = 'a';
    const B = 'b';
    const list = [
      { kind: 'transfer', wallet_id: A, amount_minor: 100000, cost_minor: 1500 },
      { kind: 'expense', wallet_id: B, amount_minor: 2000, cost_minor: 25 },
      { kind: 'income', wallet_id: B, amount_minor: 5000, cost_minor: 10 },
    ];
    expect(historyTotals(list)).toEqual({ income: 5000, expense: 2000, cost: 1535 });
    expect(historyTotals(list, B)).toEqual({ income: 5000, expense: 2000, cost: 35 });
    expect(historyTotals(list, A)).toMatchObject({ cost: 1500 });
  });

  it('a page is grouped by day in list order', () => {
    const groups = byDay(pageOf(rows, 1).rows);
    expect(groups[0]![0]).toBe('2026-12-01');
    expect(groups.flatMap(([, list]) => list)).toHaveLength(50);
  });
});

describe('every match, page by page from the API', () => {
  it('allTransactions walks every page with the cursor; filters (cost too) work; search and totals cover every match', async () => {
    const b = await browser();
    const w = await add(b, 'wallets', wallet('Cash', 100000));
    const made: string[] = [];
    for (let i = 0; i < 9; i++) {
      made.push(await add(b, 'transactions', tx(w, { amount_minor: 100 * (i + 1), cost_minor: i % 2 ? 25 : 0, note: i === 8 ? 'Taxi home' : null, occurred_on: `2026-12-${String(10 + (i % 3)).padStart(2, '0')}` })));
    }
    // Pages of 2 rows: five calls, every row once, newest first.
    const all = await b.api.allTransactions({}, 2);
    expect(all.map((t) => t.id).sort()).toEqual([...made].sort());
    expect(new Set(all.map((t) => t.id)).size).toBe(9);
    expect(all.map((t) => t.occurred_on)).toEqual([...all.map((t) => t.occurred_on)].sort().reverse());
    const withCost = await b.api.allTransactions({ has_cost: '1' }, 2);
    expect(withCost).toHaveLength(4);
    expect(withCost.every((t) => t.cost_minor === 25)).toBe(true);
    // The search runs on every match before the page is cut, so a match on any page is found.
    const found = all.filter((t) => matchesSearch(t, 'taxi'));
    expect(found).toHaveLength(1);
    expect(pageOf(found, 1).rows[0]!.note).toBe('Taxi home');
  });
});

describe('spending limits through the web client', () => {
  it('saved with the form rules, read back with the spending of the window', async () => {
    const b = await browser();
    const w = await add(b, 'wallets', wallet('Cash', 100000));
    await add(b, 'transactions', tx(w, { amount_minor: 4000, cost_minor: 100, occurred_on: '2026-12-22' }));
    const id = await add(b, 'spending_limits', { name: null, period: 'week', amount_minor: 5000, category_id: null, starts_on: null, ends_on: null });
    const limits = await b.api.spendingLimits('2026-12-23');
    expect(limits).toHaveLength(1);
    expect(limits[0]).toMatchObject({ id, from: '2026-12-21', to: '2026-12-27', spent_minor: 4100 });
  });

  it('deleting a category moves its limits to the category picked, or deletes them with "No category"', async () => {
    const b = await browser();
    const [food, groceries, third] = await b.api.categories('expense');
    const onFood = await add(b, 'spending_limits', { name: null, period: 'month', amount_minor: 5000, category_id: food!.id, starts_on: null, ends_on: null });
    const onThird = await add(b, 'spending_limits', { name: null, period: 'month', amount_minor: 5000, category_id: third!.id, starts_on: null, ends_on: null });
    expect(await deleteCategory(b.api, food!, groceries!.id)).toEqual({ kind: 'deleted', moved: 0, uncategorized: 0, limitsMoved: 1, limitsDeleted: 0 });
    expect(await deleteCategory(b.api, third!, null)).toEqual({ kind: 'deleted', moved: 0, uncategorized: 0, limitsMoved: 0, limitsDeleted: 1 });
    const left = await b.api.spendingLimits('2026-12-23');
    expect(left.map((l) => [l.id, l.category_id])).toEqual([[onFood, groceries!.id]]);
    expect(left.some((l) => l.id === onThird)).toBe(false);
  });

  it('a category that stays (a transaction added elsewhere meanwhile) gets back the limits the delete took away, and says so', async () => {
    const b = await browser();
    const w = await add(b, 'wallets', wallet('Cash', 100000));
    const [food] = await b.api.categories('expense');
    const onFood = await add(b, 'spending_limits', { name: 'Food', period: 'month', amount_minor: 5000, category_id: food!.id, starts_on: null, ends_on: null });
    let addedElsewhere = false;
    const api = {
      categories: (kind?: Parameters<typeof b.api.categories>[0]) => b.api.categories(kind),
      transactions: (f: Parameters<typeof b.api.transactions>[0]) => b.api.transactions(f),
      spendingLimits: (today: string) => b.api.spendingLimits(today),
      push: async (ms: Parameters<typeof b.api.push>[0]) => {
        if (!addedElsewhere && ms.some((m) => m.entity === 'categories' && m.op === 'delete')) {
          addedElsewhere = true;
          await add(b, 'transactions', tx(w, { category_id: food!.id }));
        }
        return b.api.push(ms);
      },
    };
    const out = await deleteCategory(api, food!, null);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining('Its spending limits were brought back.') });
    expect(out.kind === 'failed' && out.message).toContain('The category was not deleted.');
    const back = await b.api.spendingLimits('2026-12-23');
    expect(back.map((l) => [l.id, l.category_id, l.name])).toEqual([[onFood, food!.id, 'Food']]);
    expect((await b.api.categories('expense')).some((c) => c.id === food!.id)).toBe(true);
  });
});

describe('deleting a stash with its movements', () => {
  async function stashWithMoves() {
    const b = await browser();
    const cash = await add(b, 'wallets', wallet('Cash', 10000));
    const bank = await add(b, 'wallets', wallet('Bank', 10000));
    const stashId = await add(b, 'stashes', { name: 'Trip', currency_code: 'PHP', target_minor: null, target_on: null, note: null, icon: null, color: null, sort_order: 0, archived_at: null });
    for (const [walletId, kind, amount] of [
      [cash, 'allocate', 3000],
      [cash, 'withdraw', 1000],
      [bank, 'allocate', 500],
    ] as const) {
      await add(b, 'stash_movements', { stash_id: stashId, wallet_id: walletId, kind, amount_minor: amount, occurred_on: '2026-12-23', note: null });
    }
    const stash = (await b.api.stashes()).find((s) => s.id === stashId)!;
    const moves = await b.api.stashMovements(stashId);
    return { b, cash, bank, stash, moves };
  }

  it('the question names what goes back to each wallet; then the stash and its movements are gone, the money free again', async () => {
    const { b, cash, bank, stash, moves } = await stashWithMoves();
    const names = new Map([
      [cash, 'Cash'],
      [bank, 'Bank'],
    ]);
    expect(stashDeleteQuestion(stash, moves, (id) => names.get(id))).toBe(
      'Delete the stash "Trip" and its 3 movements? It still holds ₱25.00, which goes back to each wallet\'s available balance: ₱20.00 to Cash, ₱5.00 to Bank.',
    );
    expect((await b.api.wallets()).map((w) => w.available_minor).sort()).toEqual([8000, 9500]);
    expect(await deleteStash(b.api, stash, moves)).toEqual({ kind: 'deleted' });
    expect(await b.api.stashes()).toEqual([]);
    expect(await b.api.stashMovements(stash.id)).toEqual([]);
    expect((await b.api.wallets()).map((w) => [w.balance_minor, w.available_minor])).toEqual([
      [10000, 10000],
      [10000, 10000],
    ]);
  });

  it('a wallet with a negative share: the question says its available balance goes down, and it does (garp-stage5 M2)', async () => {
    const b = await browser();
    const cash = await add(b, 'wallets', wallet('Cash', 10000));
    const bank = await add(b, 'wallets', wallet('Bank', 10000));
    const stashId = await add(b, 'stashes', { name: 'Trip', currency_code: 'PHP', target_minor: null, target_on: null, note: null, icon: null, color: null, sort_order: 0, archived_at: null });
    await add(b, 'stash_movements', { stash_id: stashId, wallet_id: cash, kind: 'allocate', amount_minor: 3000, occurred_on: '2026-12-23', note: null });
    await add(b, 'stash_movements', { stash_id: stashId, wallet_id: bank, kind: 'withdraw', amount_minor: 1000, occurred_on: '2026-12-23', note: null });
    const stash = (await b.api.stashes()).find((s) => s.id === stashId)!;
    const moves = await b.api.stashMovements(stashId);
    const names = new Map([
      [cash, 'Cash'],
      [bank, 'Bank'],
    ]);
    const question = stashDeleteQuestion(stash, moves, (id) => names.get(id));
    expect(question).toContain('It holds ₱20.00 in all.');
    expect(question).toContain('₱30.00 more in Cash and ₱10.00 less in Bank.');
    const available = async () => new Map((await b.api.wallets()).map((w) => [w.id, w.available_minor]));
    const before = await available();
    expect(await deleteStash(b.api, stash, moves)).toEqual({ kind: 'deleted' });
    const after = await available();
    expect(after.get(cash)! - before.get(cash)!).toBe(3000);
    expect(after.get(bank)! - before.get(bank)!).toBe(-1000);
  });

  it('a movement added on another device since the page showed them: nothing is deleted', async () => {
    const { b, cash, stash, moves } = await stashWithMoves();
    await add(b, 'stash_movements', { stash_id: stash.id, wallet_id: cash, kind: 'allocate', amount_minor: 100, occurred_on: '2026-12-23', note: null });
    const out = await deleteStash(b.api, stash, moves);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining("This stash's movements changed on another device") });
    expect(await b.api.stashMovements(stash.id)).toHaveLength(4);
  });
});

describe('a page older than the API', () => {
  it('answers 426 with "Reload the page", not the server\'s app-update words', async () => {
    const session = new SessionStore(memoryStore());
    session.save({ token: 't', user: { id: newId(), email: 'old@nami.local', display_name: null }, datasetId: 'd' });
    const api = new NamiApi({
      baseUrl: 'http://127.0.0.1:8787',
      session,
      fetch: async () => new Response(JSON.stringify({ error: 'upgrade_required', message: 'This app version is too old for the server. Please update the app.' }), { status: 426 }),
    });
    const err = (await api.push([]).then(
      () => null,
      (e: unknown) => e,
    )) as ApiRequestError;
    expect(err).toBeInstanceOf(ApiRequestError);
    expect([err.status, err.code]).toEqual([426, 'upgrade_required']);
    expect(err.message).toMatch(/Reload the page/);
    expect(SCHEMA_VERSION).toBe(4); // 4 since 2026-12-28 (transaction title and items)
  });
});
