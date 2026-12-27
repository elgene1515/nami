// The user's requests of 2026-12-22: themes (light, dark, system default)
// and deleting categories without losing transaction history.
import { newId, type MutationBody, type PushResult } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { ApiRequestError, NamiApi } from '../src/api/client';
import { SessionStore, memoryStore } from '../src/api/session';
import type { Category, Transaction } from '../src/api/types';
import { deleteCategory } from '../src/lib/categoryDelete';
import { ConflictStore } from '../src/lib/conflicts';
import { walletValues } from '../src/lib/forms';
import { createMutation, updateMutation } from '../src/lib/mutations';
import { save } from '../src/lib/save';
import { THEME_KEY, applyTheme, readThemeChoice, resolveTheme } from '../src/theme';

describe('themes', () => {
  it('the saved choice; anything else means "system"', () => {
    const store = memoryStore();
    expect(readThemeChoice(store)).toBe('system');
    store.setItem(THEME_KEY, 'dark');
    expect(readThemeChoice(store)).toBe('dark');
    store.setItem(THEME_KEY, 'purple');
    expect(readThemeChoice(store)).toBe('system');
    expect(readThemeChoice(null)).toBe('system');
    expect(
      readThemeChoice({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe('system');
  });

  it('system follows the OS; light and dark do not', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });

  it('applyTheme sets data-theme, the color scheme and the theme color', () => {
    const meta = { content: '', setAttribute(_: string, v: string) { this.content = v; } };
    const doc = { documentElement: { dataset: {} as Record<string, string>, style: {} as Record<string, string> }, querySelector: () => meta };
    applyTheme(doc as unknown as Document, 'dark');
    expect(doc.documentElement.dataset.theme).toBe('dark');
    expect(doc.documentElement.style.colorScheme).toBe('dark');
    expect(meta.content).toBe('#111a1f');
  });
});

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
async function browser(email = `cat${++n}@nami.local`) {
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

async function setup() {
  const b = await browser();
  const v = walletValues({ name: 'Cash', kind: 'cash', opening: '1000', color: '' });
  if (!v.ok) throw new Error('form');
  const wallet = await add(b, 'wallets', v.values);
  const [food, groceries] = await b.api.categories('expense');
  for (const amount of [1000, 2500]) {
    await add(b, 'transactions', { kind: 'expense', wallet_id: wallet, to_wallet_id: null, category_id: food!.id, amount_minor: amount, occurred_on: '2026-12-21', note: null });
  }
  return { b, food: food!, groceries: groceries! };
}

describe('deleting a category', () => {
  it('its transactions move to the category picked, then it is deleted; balances unchanged', async () => {
    const { b, food, groceries } = await setup();
    const before = (await b.api.wallets())[0]!.balance_minor;
    const out = await deleteCategory(b.api, food, groceries.id);
    expect(out).toEqual({ kind: 'deleted', moved: 2, uncategorized: 0, limitsMoved: 0, limitsDeleted: 0 });
    expect((await b.api.categories()).some((c) => c.id === food.id)).toBe(false);
    const txs = await b.api.transactions();
    expect(txs.map((t: Transaction) => t.category_id)).toEqual([groceries.id, groceries.id]);
    expect((await b.api.wallets())[0]!.balance_minor).toBe(before);
  });

  it('"No category" keeps the transactions with no category; a default category can be deleted too', async () => {
    const { b, food } = await setup();
    expect(await deleteCategory(b.api, food, null)).toEqual({ kind: 'deleted', moved: 2, uncategorized: 0, limitsMoved: 0, limitsDeleted: 0 });
    expect((await b.api.transactions()).every((t: Transaction) => t.category_id === null)).toBe(true);
  });

  it('an unused category is deleted at once; a target of the other kind is refused', async () => {
    const { b, groceries } = await setup();
    const [salary] = await b.api.categories('income');
    expect(await deleteCategory(b.api, groceries, salary!.id)).toMatchObject({ kind: 'failed', message: expect.stringContaining('expense') });
    expect(await deleteCategory(b.api, groceries, null)).toEqual({ kind: 'deleted', moved: 0, uncategorized: 0, limitsMoved: 0, limitsDeleted: 0 });
  });

  it('R2: transactions of the other kind (kind changed after use) go to No category; the rest to the target', async () => {
    const { b, food } = await setup();
    const fresh = (await b.api.categories()).find((c) => c.id === food.id)!;
    const flip = updateMutation('categories', fresh, { kind: 'income' });
    if (!flip || !flip.ok) throw new Error('build');
    expect((await save(b.api, b.conflicts, [flip.mutation])).kind).toBe('saved');
    const nowIncome = (await b.api.categories()).find((c) => c.id === food.id)!;
    const [salary] = await b.api.categories('income');
    const target = salary!.id === food.id ? (await b.api.categories('income'))[1]! : salary!;
    expect(await deleteCategory(b.api, nowIncome, target.id)).toEqual({ kind: 'deleted', moved: 2, uncategorized: 2, limitsMoved: 0, limitsDeleted: 0 });
    expect((await b.api.transactions()).every((t: Transaction) => t.category_id === null)).toBe(true);
  });

  it('a category renamed on another device since the page showed it: nothing is moved or deleted', async () => {
    const { b, food, groceries } = await setup();
    const other = await browser(b.user.email);
    const [fresh] = (await other.api.categories('expense')).filter((c) => c.id === food.id);
    const rename = updateMutation('categories', fresh!, { name: 'Meals' });
    if (!rename || !rename.ok) throw new Error('build');
    expect((await save(other.api, other.conflicts, [rename.mutation])).kind).toBe('saved');
    expect(await deleteCategory(b.api, food, groceries.id)).toMatchObject({ kind: 'failed', message: expect.stringContaining('changed on another device') });
    expect((await b.api.transactions({ category_id: food.id })).length).toBe(2);
  });

  it('a transaction added on another device meanwhile: the server refuses the delete (rule 9)', async () => {
    const cat = { id: newId(), user_id: newId(), name: 'Food', kind: 'expense', icon: null, color: null, sort_order: 0, archived_at: null, created_at: '2026-12-22T00:00:00.000Z', updated_at: '2026-12-22T00:00:00.000Z', deleted_at: null, server_seq: 1 } as Category;
    const api = {
      categories: async () => [cat],
      transactions: async () => [],
      spendingLimits: async () => [],
      push: async (ms: MutationBody[]) => ms.map((m) => ({ mutation_id: m.mutation_id, status: 'conflict', reason: 'has_children', fields: [] }) as PushResult),
    };
    expect(await deleteCategory(api, cat, null)).toMatchObject({ kind: 'failed', message: expect.stringContaining('another device') });
  });

  const fakeCat = (patch: Partial<Category> = {}) =>
    ({ id: newId(), user_id: newId(), name: 'Food', kind: 'expense', icon: null, color: null, sort_order: 0, archived_at: null, created_at: '2026-12-22T00:00:00.000Z', updated_at: '2026-12-22T00:00:00.000Z', deleted_at: null, server_seq: 1, ...patch }) as Category;

  it('an archived target is refused before anything moves', async () => {
    const cat = fakeCat();
    const archived = fakeCat({ name: 'Old', archived_at: '2026-12-21T00:00:00.000Z' });
    const api = {
      categories: async () => [cat, archived],
      transactions: async () => {
        throw new Error('not reached');
      },
      spendingLimits: async () => {
        throw new Error('not reached');
      },
      push: async () => {
        throw new Error('not reached');
      },
    };
    expect(await deleteCategory(api, cat, archived.id)).toMatchObject({ kind: 'failed', message: expect.stringContaining('not archived') });
  });

  it('a connection failure part way says the category was not deleted and how many moved', async () => {
    const cat = fakeCat();
    const tx = (id: string) => ({ id, user_id: cat.user_id, kind: 'expense', wallet_id: newId(), to_wallet_id: null, category_id: cat.id, amount_minor: 100, cost_minor: 0, occurred_on: '2026-12-21', note: null, created_at: cat.created_at, updated_at: cat.updated_at, deleted_at: null, server_seq: 2 }) as unknown as Transaction;
    let round = 0;
    const api = {
      categories: async () => [cat],
      transactions: async () => [tx(newId())],
      spendingLimits: async () => [],
      push: async (ms: MutationBody[]) => {
        if (++round === 2) throw new ApiRequestError(0, 'timeout', 'The API did not answer in time.');
        return ms.map((m) => ({ mutation_id: m.mutation_id, status: 'applied' }) as PushResult);
      },
    };
    const out = await deleteCategory(api, cat, null);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining('The category was not deleted') });
    expect(out.kind === 'failed' && out.message).toContain('1 transaction was already moved');
  });
});
