// Sample transactions (2026-12-26): the parts of scripts/sample-transactions.mjs
// that do the work, kept apart so the tests can run them against the API's
// in-memory test server. Plain JavaScript for Node, no packages: it talks to
// the API only through its normal routes (sign in, read, sync push), so the
// server checks every sample like any other entry.
//
// Every sample's note starts with SAMPLE_PREFIX, and --remove touches only
// rows whose note starts with it.
import { createHash, randomUUID } from 'node:crypto';

export const SAMPLE_PREFIX = '[sample]';
/** How many samples, over how many days (today and the days before it). */
export const SAMPLE_COUNT = 30;
export const SAMPLE_DAYS = 10;
/** The protocol's largest push (packages/shared, MAX_BATCH). */
export const PUSH_BATCH = 100;
/** The protocol version the script speaks (packages/shared, SCHEMA_VERSION). */
export const SCHEMA_VERSION = 4;

/** The device's local date, `offset` days from today ("2026-12-26"). */
export function localDate(now, offset = 0) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * A device id for the script that stays the same for one user (so the server
 * sees one "device", not a new one on every run) and differs between users
 * (a device belongs to one user). A UUID shape the server accepts.
 */
export function deviceIdFor(userId) {
  const h = createHash('sha256').update(`nami-sample-script:${userId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) % 4]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The first wallet that is not archived (the list comes in the app's order). */
export function pickWallet(wallets) {
  return wallets.find((w) => !w.archived_at && !w.deleted_at) ?? null;
}

/** Up to 4 expense categories and 1 income category that are not archived. */
export function pickCategories(categories) {
  const live = categories.filter((c) => !c.archived_at && !c.deleted_at);
  return {
    expense: live.filter((c) => c.kind === 'expense').slice(0, 4),
    income: live.find((c) => c.kind === 'income') ?? null,
  };
}

const EXPENSE_NOTES = ['coffee', 'lunch', 'jeepney fare', 'snacks', 'mobile load', 'groceries', 'water', 'parking', 'pharmacy'];
/** Expense amounts in centavos, in turn (₱45 to ₱300). */
const EXPENSE_AMOUNTS = [12000, 8500, 25000, 6000, 17500, 9500, 30000, 4500, 15000];
/** Three incomes, early in the ten days, so the wallet never runs low. */
const INCOMES = [
  { day: 9, amount: 250000, note: 'side job' },
  { day: 6, amount: 180000, note: 'allowance', cost: 1500 },
  { day: 3, amount: 150000, note: 'refund' },
];
/** Expenses with a small cost (a fee), by their place among the expenses. */
const EXPENSE_COSTS = new Map([
  [2, 1000],
  [11, 2500],
  [20, 500],
]);

/**
 * The 30 sample rows: 3 incomes and 27 expenses over the last 10 days (3 a
 * day), all in one wallet, expenses spread over the expense categories in
 * turn; 4 have a small cost (3 expenses and 1 income). Income comes early
 * in the ten days, so even a wallet that starts at ₱0 never goes below zero
 * (lowestRunningBalance), and the ten days end above where they started.
 */
export function planSamples({ now, userId, walletId, expenseCategories, incomeCategory, newId = randomUUID }) {
  if (expenseCategories.length === 0) throw new Error('No expense category to use.');
  const stamp = now.toISOString();
  const rows = [];
  let e = 0;
  for (let day = SAMPLE_DAYS - 1; day >= 0; day--) {
    const income = INCOMES.find((i) => i.day === day);
    const slots = income ? 2 : 3;
    if (income) {
      rows.push(row({ kind: 'income', category: incomeCategory, amount: income.amount, cost: income.cost ?? 0, note: income.note, day }));
    }
    for (let k = 0; k < slots && rows.length < SAMPLE_COUNT; k++, e++) {
      const category = expenseCategories[e % expenseCategories.length];
      rows.push(row({ kind: 'expense', category, amount: EXPENSE_AMOUNTS[e % EXPENSE_AMOUNTS.length], cost: EXPENSE_COSTS.get(e) ?? 0, note: EXPENSE_NOTES[e % EXPENSE_NOTES.length], day }));
    }
  }
  return rows;

  function row({ kind, category, amount, cost, note, day }) {
    return {
      id: newId(),
      user_id: userId,
      created_at: stamp,
      updated_at: stamp,
      deleted_at: null,
      kind,
      wallet_id: walletId,
      to_wallet_id: null,
      category_id: category ? category.id : null,
      amount_minor: amount,
      cost_minor: cost,
      occurred_on: localDate(now, -day),
      note: `${SAMPLE_PREFIX} ${note}`,
      // SCHEMA_VERSION 4: samples have no title and no item rows.
      title: null,
      items: null,
    };
  }
}

/** The lowest the wallet gets while the samples run in date order, from `start` (centavos). */
export function lowestRunningBalance(rows, start = 0) {
  const byDate = [...rows].sort((a, b) => (a.occurred_on < b.occurred_on ? -1 : a.occurred_on > b.occurred_on ? 1 : 0));
  let balance = start;
  let lowest = start;
  for (const r of byDate) {
    balance += (r.kind === 'income' ? r.amount_minor : -r.amount_minor) - r.cost_minor;
    lowest = Math.min(lowest, balance);
  }
  return lowest;
}

/** Only rows the script made: a note that starts with "[sample]". Nothing else is ever touched. */
export function isSample(row) {
  return typeof row.note === 'string' && row.note.startsWith(SAMPLE_PREFIX) && !row.deleted_at;
}

const TRANSACTION_FIELDS = ['user_id', 'created_at', 'updated_at', 'deleted_at', 'kind', 'wallet_id', 'to_wallet_id', 'category_id', 'amount_minor', 'cost_minor', 'occurred_on', 'note', 'title', 'items'];
/** What a delete must name as it saw it (every data field; deleted_at null), as the apps send. */
const EXPECT_FIELDS = ['kind', 'wallet_id', 'to_wallet_id', 'category_id', 'amount_minor', 'cost_minor', 'occurred_on', 'note', 'title', 'items', 'deleted_at'];

/** A create per row, as the apps send them (expect null). */
export function createMutations(rows, newId = randomUUID) {
  return rows.map((r) => {
    const set = {};
    for (const f of TRANSACTION_FIELDS) set[f] = r[f];
    return { mutation_id: newId(), entity: 'transactions', op: 'create', id: r.id, set, expect: null };
  });
}

/** A soft delete per sample row, with the row as the server sent it (a change made meanwhile becomes a conflict, not a loss). */
export function deleteMutations(rows, now, newId = randomUUID) {
  const stamp = now.toISOString();
  return rows.filter(isSample).map((r) => {
    const expect = {};
    for (const f of EXPECT_FIELDS) expect[f] = f === 'deleted_at' ? null : (r[f] ?? null);
    return { mutation_id: newId(), entity: 'transactions', op: 'delete', id: r.id, set: { deleted_at: stamp, updated_at: stamp }, expect };
  });
}

/** The list in pieces of at most `size`. */
export function batches(list, size = PUSH_BATCH) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * How to read the password (garp-sample-script S1, S1b): "raw" in a real
 * terminal (nothing echoed; Git Bash usually gives node one through
 * winpty); "refuse" when the input is not a terminal but the screen is, or
 * when both are pipes inside Git Bash or mintty (MSYSTEM or
 * TERM_PROGRAM=mintty: "node.exe" typed in full there shows what you type);
 * "line" when both are pipes elsewhere (input piped in, no screen to show it on).
 */
export function passwordInput(stdinIsTTY, stdoutIsTTY, env = {}) {
  if (stdinIsTTY) return 'raw';
  if (stdoutIsTTY) return 'refuse';
  return env.MSYSTEM || env.TERM_PROGRAM === 'mintty' ? 'refuse' : 'line';
}

/**
 * One chunk of keys typed into the hidden password (raw mode): Enter or
 * Ctrl+D finish, Ctrl+C cancels, Backspace removes the last character, and
 * arrow keys, Tab, Esc and other control keys are ignored, so nothing the
 * user cannot see slips into the password (code review).
 */
export function hiddenKeys(typed, chunk) {
  if (chunk.startsWith('\u001b')) return { typed, done: false, cancel: false }; // arrow keys, Esc, F-keys
  let text = typed;
  for (const ch of chunk) {
    if (ch === '\r' || ch === '\n' || ch === '\u0004') return { typed: text, done: true, cancel: false };
    if (ch === '\u0003') return { typed: '', done: false, cancel: true };
    if (ch === '\u007f' || ch === '\b') text = [...text].slice(0, -1).join('');
    else if (ch >= ' ') text += ch;
  }
  return { typed: text, done: false, cancel: false };
}

/** What the script says when it refuses to read a password it cannot hide. */
export const HIDDEN_INPUT_MESSAGE = 'Run this in PowerShell or cmd, so your password stays hidden.';

/** The sign-in body: a 6-digit answer is a PIN (a password always has a letter), anything else a password. */
export function loginBody(identifier, secret) {
  return /^\d{6}$/.test(secret) ? { identifier, pin: secret } : { identifier, password: secret };
}

/**
 * The API, signed in: `request(method, path, body)` returns the parsed JSON
 * or throws an Error with the API's message (never the token).
 */
export async function pushAll(request, userId, mutations) {
  const results = [];
  for (const part of batches(mutations)) {
    const res = await request('POST', '/sync/push', {
      device_id: deviceIdFor(userId),
      platform: 'web',
      schema_version: SCHEMA_VERSION,
      mutations: part,
    });
    results.push(...res.results);
  }
  return results;
}

/** Every transaction of the user, page by page (the API's cursor, as the apps read them). */
export async function allTransactions(request) {
  const out = [];
  let after = '';
  for (;;) {
    const q = `/api/transactions?limit=1000${after ? `&after=${encodeURIComponent(after)}` : ''}`;
    const { transactions } = await request('GET', q);
    out.push(...transactions);
    if (transactions.length < 1000) return out;
    const last = transactions[transactions.length - 1];
    after = `${last.occurred_on}|${last.created_at}|${last.id}`;
  }
}

/** Adds the 30 samples. Stops with a clear message when there is no wallet or no expense category. */
export async function addSamples(request, user, now = new Date()) {
  const { wallets } = await request('GET', '/api/wallets');
  const wallet = pickWallet(wallets);
  if (!wallet) throw new Error('No wallet yet: add a wallet in NAMI first (Wallets), then run this again.');
  const { categories } = await request('GET', '/api/categories');
  const picked = pickCategories(categories);
  if (picked.expense.length === 0) throw new Error('No expense category yet: add one in NAMI first (Categories), then run this again.');
  const rows = planSamples({ now, userId: user.id, walletId: wallet.id, expenseCategories: picked.expense, incomeCategory: picked.income });
  const results = await pushAll(request, user.id, createMutations(rows));
  const added = results.filter((r) => r.status === 'applied').length;
  const problems = results.filter((r) => r.status !== 'applied' && r.status !== 'unchanged');
  return { added, problems, wallet: wallet.name, from: rows[0].occurred_on, to: rows[rows.length - 1].occurred_on, lowest: lowestRunningBalance(rows, 0) };
}

/** Deletes every sample (note starting with "[sample]") and nothing else. */
export async function removeSamples(request, user, now = new Date()) {
  const samples = (await allTransactions(request)).filter(isSample);
  if (samples.length === 0) return { removed: 0, problems: [] };
  const results = await pushAll(request, user.id, deleteMutations(samples, now));
  const removed = results.filter((r) => r.status === 'applied').length;
  const problems = results.filter((r) => r.status !== 'applied' && r.status !== 'unchanged');
  return { removed, problems };
}
