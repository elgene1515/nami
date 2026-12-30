// Sample transactions (2026-12-26): the parts of scripts/sample-transactions.mjs
// that do the work, run here without the user's API: the date spread, the
// amounts, the notes, the "[sample]"-only remove filter, the payloads against
// the shared protocol, and add-then-remove end to end against the in-memory
// test API (only the samples go; everything else stays).
import { MAX_BATCH, PushMutationSchema, PushRequestSchema, SCHEMA_VERSION, UUID_RE, cleanMutation, newId, validateRow } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  HIDDEN_INPUT_MESSAGE,
  PUSH_BATCH,
  SAMPLE_COUNT,
  SAMPLE_PREFIX,
  SCHEMA_VERSION as SCRIPT_SCHEMA_VERSION,
  addSamples,
  batches,
  createMutations,
  deleteMutations,
  deviceIdFor,
  hiddenKeys,
  isSample,
  localDate,
  loginBody,
  lowestRunningBalance,
  passwordInput,
  pickCategories,
  pickWallet,
  planSamples,
  removeSamples,
  type Request,
} from '../../../scripts/sample-lib.mjs';
import { Device, call, create, rows, signIn, startTestServer, type SignedIn, type TestServer } from './helpers';

const NOW = new Date(2026, 11, 26, 10, 30); // Dec 26, 10:30 on this PC's clock
const user = '5d0c7a1e-1b2c-4d3e-8f40-5a6b7c8d9e0f';
const wallet = '6e1d8b2f-2c3d-4e4f-9a51-6b7c8d9e0f1a';
const cats = [
  { id: '7f2e9c30-3d4e-4f50-8b62-7c8d9e0f1a2b', kind: 'expense' },
  { id: '80309d41-4e5f-4061-9c73-8d9e0f1a2b3c', kind: 'expense' },
];
const income = { id: '91410e52-5f60-4172-8d84-9e0f1a2b3c4d', kind: 'income' };

describe('the samples', () => {
  const plan = planSamples({ now: NOW, userId: user, walletId: wallet, expenseCategories: cats, incomeCategory: income });

  it('30 entries over the last 10 local days, today included, 3 a day', () => {
    expect(SAMPLE_COUNT).toBe(30);
    expect(plan).toHaveLength(30);
    const days = [...new Set(plan.map((r) => r.occurred_on))];
    expect(days).toEqual(Array.from({ length: 10 }, (_, i) => localDate(NOW, i - 9)));
    expect(days[9]).toBe('2026-12-26');
    expect(days[0]).toBe('2026-12-17');
    for (const d of days) expect(plan.filter((r) => r.occurred_on === d)).toHaveLength(3);
    // Local dates across a month and a year: Jan 1 minus 1 day is Dec 31.
    expect(localDate(new Date(2027, 0, 1, 0, 5), -1)).toBe('2026-12-31');
  });

  it('mostly expenses over the expense categories in turn, 3 incomes, 4 with a small cost, all in one wallet', () => {
    const incomes = plan.filter((r) => r.kind === 'income');
    const expenses = plan.filter((r) => r.kind === 'expense');
    expect(incomes).toHaveLength(3);
    expect(expenses).toHaveLength(27);
    expect(new Set(expenses.map((r) => r.category_id))).toEqual(new Set(cats.map((c) => c.id)));
    expect(incomes.every((r) => r.category_id === income.id)).toBe(true);
    const withCost = plan.filter((r) => r.cost_minor > 0);
    expect(withCost).toHaveLength(4);
    expect(withCost.every((r) => r.cost_minor <= 2500)).toBe(true);
    expect(plan.every((r) => r.wallet_id === wallet && r.to_wallet_id === null && r.user_id === user)).toBe(true);
    expect(plan.every((r) => r.amount_minor > 0 && Number.isInteger(r.amount_minor))).toBe(true);
  });

  it('a wallet that starts at ₱0 never goes below zero, and ends higher', () => {
    expect(lowestRunningBalance(plan, 0)).toBeGreaterThanOrEqual(0);
    const net = plan.reduce((s, r) => s + (r.kind === 'income' ? r.amount_minor : -r.amount_minor) - r.cost_minor, 0);
    expect(net).toBeGreaterThan(0);
  });

  it('every note starts with "[sample]"', () => {
    expect(SAMPLE_PREFIX).toBe('[sample]');
    expect(plan.every((r) => typeof r.note === 'string' && r.note.startsWith('[sample] '))).toBe(true);
  });

  it('the payloads pass the shared protocol, row and push contracts', () => {
    const muts = createMutations(plan);
    for (const m of muts) {
      expect(PushMutationSchema.safeParse(m).success).toBe(true);
      expect(cleanMutation(m, user).ok, JSON.stringify(m)).toBe(true);
      expect(validateRow('transactions', { id: m.id, ...m.set }).ok).toBe(true);
    }
    const body = { device_id: deviceIdFor(user), platform: 'web', schema_version: SCHEMA_VERSION, mutations: muts };
    expect(PushRequestSchema.safeParse(body).success).toBe(true);
    const dels = deleteMutations(plan, NOW);
    for (const m of dels) expect(PushMutationSchema.safeParse(m).success).toBe(true);
    expect(dels[0]!.expect).toMatchObject({ cost_minor: plan[0]!.cost_minor, deleted_at: null, note: plan[0]!.note });
  });

  it('one stable device id per user, in the UUID shape the server accepts; pushes in pieces of at most 100', () => {
    expect(deviceIdFor(user)).toMatch(UUID_RE);
    expect(deviceIdFor(user)).toBe(deviceIdFor(user));
    expect(deviceIdFor(user)).not.toBe(deviceIdFor(wallet));
    expect(batches(Array.from({ length: 30 }))).toHaveLength(1);
    expect(batches(Array.from({ length: 230 })).map((b) => b.length)).toEqual([100, 100, 30]);
  });

  it('speaks the shared protocol: its schema version and push size are the shared ones (garp M3)', () => {
    expect(SCRIPT_SCHEMA_VERSION).toBe(SCHEMA_VERSION);
    expect(PUSH_BATCH).toBe(MAX_BATCH);
  });

  it('reads the password hidden in a terminal, refuses where it would show (Git Bash), reads a line when both are piped (garp S1)', () => {
    expect(passwordInput(true, true)).toBe('raw');
    expect(passwordInput(true, false)).toBe('raw');
    expect(passwordInput(false, true)).toBe('refuse');
    expect(passwordInput(undefined, true)).toBe('refuse');
    expect(passwordInput(false, false)).toBe('line');
    // Both pipes inside Git Bash or mintty ("node.exe" typed in full): the typed password could show, so refuse (garp S1b).
    expect(passwordInput(false, false, { MSYSTEM: 'MINGW64' })).toBe('refuse');
    expect(passwordInput(false, false, { TERM_PROGRAM: 'mintty' })).toBe('refuse');
    // Elsewhere both pipes are fine (input piped in, as the tests do), and a real terminal always is.
    expect(passwordInput(false, false, { TERM_PROGRAM: 'vscode' })).toBe('line');
    expect(passwordInput(true, true, { MSYSTEM: 'MINGW64' })).toBe('raw');
    expect(HIDDEN_INPUT_MESSAGE).toBe('Run this in PowerShell or cmd, so your password stays hidden.');
  });

  it('the hidden password: Enter or Ctrl+D finish, Ctrl+C cancels, Backspace removes, arrow keys and control keys are ignored, spaces kept', () => {
    let t = '';
    for (const chunk of ['1', '2', '3', '4', '5', '\u001b[D', '\t', '6']) t = hiddenKeys(t, chunk).typed;
    expect(t).toBe('123456');
    expect(hiddenKeys('abc', '\u007f')).toEqual({ typed: 'ab', done: false, cancel: false });
    expect(hiddenKeys('Secret 12', ' \r')).toEqual({ typed: 'Secret 12 ', done: true, cancel: false });
    expect(hiddenKeys('abc', '\u0004')).toMatchObject({ typed: 'abc', done: true });
    expect(hiddenKeys('abc', '\u0003')).toEqual({ typed: '', done: false, cancel: true });
    // A pasted chunk is kept as typed.
    expect(hiddenKeys('', 'pass word9')).toMatchObject({ typed: 'pass word9', done: false });
  });

  it('piped in, one reader serves both questions, and the password is not trimmed', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const cli = readFileSync(join(__dirname, '..', '..', '..', 'scripts', 'sample-transactions.mjs'), 'utf8');
    expect(cli).toContain('if (!piped) piped = createInterface({ input: stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();');
    expect(cli).toContain("if (how === 'line') return nextLine(question); // both piped: no screen to show it on");
    // The refusal comes before any question.
    expect(cli.indexOf("if (how === 'refuse') throw new Error(HIDDEN_INPUT_MESSAGE);")).toBeLessThan(cli.indexOf("await ask('Email or username: ')"));
    expect(cli).toContain('const how = passwordInput(stdin.isTTY, stdout.isTTY, process.env);');
  });

  it('a 6-digit answer signs in with the PIN, anything else with the password', () => {
    expect(loginBody('ana', '123456')).toEqual({ identifier: 'ana', pin: '123456' });
    expect(loginBody('ana', 'secret12')).toEqual({ identifier: 'ana', password: 'secret12' });
  });

  it('remove touches only notes that start with "[sample]"', () => {
    expect(isSample({ note: '[sample] coffee' })).toBe(true);
    for (const note of [null, '', 'coffee', ' [sample] coffee', '[Sample] coffee', 'my [sample] note', 'sample coffee']) {
      expect(isSample({ note }), String(note)).toBe(false);
    }
    expect(isSample({ note: '[sample] gone', deleted_at: '2026-12-26T00:00:00.000Z' })).toBe(false);
    expect(deleteMutations([{ id: newId(), note: 'rent', kind: 'expense' }], NOW)).toHaveLength(0);
  });

  it('it picks the first wallet and categories that are not archived', () => {
    expect(pickWallet([{ id: 'a', archived_at: '2026-01-01T00:00:00.000Z' }, { id: 'b', archived_at: null }])).toMatchObject({ id: 'b' });
    expect(pickWallet([])).toBeNull();
    const picked = pickCategories([
      { id: 'x', kind: 'expense', archived_at: '2026-01-01T00:00:00.000Z' },
      { id: 'y', kind: 'expense', archived_at: null },
      { id: 'z', kind: 'income', archived_at: null },
    ]);
    expect(picked.expense.map((c) => c.id)).toEqual(['y']);
    expect(picked.income?.id).toBe('z');
  });
});

describe('add, then remove, against the in-memory test API', () => {
  let server: TestServer;
  let me: SignedIn;
  let request: Request;

  beforeAll(async () => {
    server = await startTestServer();
    me = await signIn(server);
    // The script's request: JSON, the token, no Origin (Node sends none), errors with the API's message.
    request = async (method, path, body) => {
      const r = await call(server, method, path, { token: me.token, body });
      if (r.status >= 300) throw new Error(r.body?.message ?? `error ${r.status}`);
      return r.body;
    };
  });
  afterAll(() => server.close());

  it('stops with a clear message when there is no wallet yet', async () => {
    await expect(addSamples(request, { id: me.userId }, NOW)).rejects.toThrow(/No wallet yet/);
  });

  it('adds 30 samples through the normal push, and remove deletes only them', async () => {
    const device = new Device(server, me, 'web');
    const w = await create(device, 'wallets', { ...rows.wallet(me.userId), id: newId(), opening_balance_minor: 0 });
    const food = await create(device, 'categories', { ...rows.category(me.userId), id: newId(), name: 'Food' });
    await create(device, 'categories', { ...rows.category(me.userId), id: newId(), name: 'Transport' });
    await create(device, 'categories', { ...rows.category(me.userId), id: newId(), name: 'Salary', kind: 'income' });
    // Two entries of the user's own, one with "[sample]" inside but not at the start.
    const base = { user_id: me.userId, created_at: NOW.toISOString(), updated_at: NOW.toISOString(), deleted_at: null, to_wallet_id: null, cost_minor: 0, kind: 'expense', wallet_id: w.id, category_id: food.id };
    await create(device, 'transactions', { ...base, id: newId(), amount_minor: 100000, occurred_on: '2026-12-20', note: 'rent' });
    await create(device, 'transactions', { ...base, id: newId(), amount_minor: 5000, occurred_on: '2026-12-21', note: 'my [sample] note' });

    const added = await addSamples(request, { id: me.userId }, NOW);
    expect(added).toMatchObject({ added: 30, problems: [], wallet: 'Cash', from: '2026-12-17', to: '2026-12-26' });
    let list = (await request('GET', '/api/transactions?limit=1000')).transactions as Array<{ note: string | null }>;
    expect(list).toHaveLength(32);
    expect(list.filter((t) => t.note?.startsWith('[sample]'))).toHaveLength(30);

    const removed = await removeSamples(request, { id: me.userId }, NOW);
    expect(removed).toEqual({ removed: 30, problems: [] });
    list = (await request('GET', '/api/transactions?limit=1000')).transactions;
    expect(list.map((t) => t.note).sort()).toEqual(['my [sample] note', 'rent']);
    // Again: nothing left to remove.
    expect(await removeSamples(request, { id: me.userId }, NOW)).toEqual({ removed: 0, problems: [] });
  });
});
