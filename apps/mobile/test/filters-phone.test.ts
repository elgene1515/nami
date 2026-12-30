// The finishing round's filters on the phone (2026-12-29): Activity's Wallet
// and Type, with the web's choices and words and the server's matching rules
// (checked against the real API, in-process, in-memory PGlite, no port);
// totals that count only the costs the picked wallet paid; "View all",
// Activity's memory and "Clear filters" carrying all four; "Clear filters" on
// the Loans list too; the chart and tile notes never showing dates that
// cannot be used (P12); and Back from All transactions showing its filters on
// Activity (P14). The screens' source is checked for what the user sees.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_WALLETS, TRANSACTION_TYPE_OPTIONS, costCounts, defaultTransactionFilters, exactSum, matchesWalletAndType, type TransactionTypeFilter } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { forgetActivity, keepActivity, rememberActivity, rememberedActivity } from '../src/state/activityMemory';
import { totalsDates } from '../src/ui/format';
import { Phone, wallet } from './phone';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const screen = code('src/screens/Transactions.tsx');
const loansScreen = code('src/screens/Loans.tsx');
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;

/** One phone (a new user each time) with two wallets and every kind of entry, with and without costs, synced. */
async function setUp() {
  const p = await Phone.signIn(server, `filters-phone-${++n}@nami.local`);
  const A = p.add('wallets', wallet('Cash', 500000));
  const B = p.add('wallets', wallet('GCash', 500000));
  const on = '2026-12-20';
  const t = {
    expenseA: p.add('transactions', { kind: 'expense', wallet_id: A, amount_minor: 10000, cost_minor: 1500, occurred_on: on }),
    expenseB: p.add('transactions', { kind: 'expense', wallet_id: B, amount_minor: 4000, occurred_on: on }),
    incomeB: p.add('transactions', { kind: 'income', wallet_id: B, amount_minor: 30000, occurred_on: on }),
    transferAB: p.add('transactions', { kind: 'transfer', wallet_id: A, to_wallet_id: B, amount_minor: 20000, cost_minor: 2500, occurred_on: on }),
    transferBA: p.add('transactions', { kind: 'transfer', wallet_id: B, to_wallet_id: A, amount_minor: 5000, occurred_on: on }),
  };
  await p.sync();
  expect(p.outbox()).toHaveLength(0);
  return { p, A, B, t };
}

/** The server's own list for these filters (the web's source), as ids. */
async function serverIds(p: Phone, walletId: string, kind: TransactionTypeFilter): Promise<string[]> {
  const q = new URLSearchParams();
  if (walletId) q.set('wallet_id', walletId);
  if (kind === 'cost') q.set('has_cost', '1');
  else if (kind) q.set('kind', kind);
  const res = await server.app.request(`http://192.168.1.20:8787/api/transactions?${q.toString()}`, { headers: { Authorization: `Bearer ${p.token}` } });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { transactions: Array<{ id: string }> };
  return body.transactions.map((x) => x.id).sort();
}

/** What Activity keeps on this phone for these filters (useActivity's rule). */
const phoneRows = (p: Phone, walletId: string, kind: TransactionTypeFilter) =>
  p
    .rows('transactions')
    .filter((t) =>
      matchesWalletAndType(
        { kind: String(t.kind), wallet_id: String(t.wallet_id), to_wallet_id: t.to_wallet_id ? String(t.to_wallet_id) : null, cost_minor: Number(t.cost_minor ?? 0) },
        walletId,
        kind,
      ),
    );

describe('Activity\x27s Wallet and Type match what the web shows', () => {
  it('every wallet and type choice finds the same entries as the server\x27s list (to_wallet counts, "With a cost" is any kind)', async () => {
    const { p, A, B, t } = await setUp();
    for (const walletId of ['', A, B]) {
      for (const { value: kind } of TRANSACTION_TYPE_OPTIONS) {
        const mine = phoneRows(p, walletId, kind)
          .map((r) => r.id)
          .sort();
        expect(mine, `wallet ${walletId || 'all'}, type ${kind || 'all'}`).toEqual(await serverIds(p, walletId, kind));
      }
    }
    // The cases that matter, spelled out.
    expect(phoneRows(p, B, '').map((r) => r.id).sort()).toEqual([t.expenseB, t.incomeB, t.transferAB, t.transferBA].sort());
    expect(phoneRows(p, '', 'cost').map((r) => r.id).sort()).toEqual([t.expenseA, t.transferAB].sort());
  });

  it('the totals count only the costs the picked wallet paid (the web\x27s History totals)', async () => {
    const { p, A, B } = await setUp();
    const costs = (walletId: string) =>
      exactSum(
        phoneRows(p, walletId, '')
          .filter((r) => costCounts({ wallet_id: String(r.wallet_id) }, walletId))
          .map((r) => Number(r.cost_minor ?? 0)),
      );
    expect(costs('')).toBe(4000);
    expect(costs(A)).toBe(4000);
    // The transfer from A into B is listed under B, but A paid its cost.
    expect(costs(B)).toBe(0);
    expect(phoneRows(p, B, 'cost')).toHaveLength(1);
  });

  it('the screen filters, totals and day nets with these rules; the charts keep every wallet and type, as on the web', () => {
    const activity = fn(screen, 'useActivity');
    expect(activity).toContain('const [walletId, setWalletId] = useState(start.walletId);');
    expect(activity).toContain('const [kind, setKind] = useState<TransactionTypeFilter>(start.kind);');
    expect(activity).toMatch(/matchesWalletAndType\(\s*\{ kind: String\(t\.kind\), wallet_id: String\(t\.wallet_id\), to_wallet_id: textOrNull\(t\.to_wallet_id\), cost_minor: num\(t\.cost_minor\) \},\s*walletId,\s*kind,\s*\) &&\s*matchesSearch\(/);
    expect(activity).toContain('[inRange, query, names, walletId, kind],');
    expect(activity).toContain('costs = exactSum(found.filter((t) => costCounts(t, walletId)).map((t) => t.cost_minor));');
    // An unknown wallet becomes all wallets, as on the web; the choices are every wallet, archived ones too.
    expect(activity).toContain("if (walletId && !wallets.some((w) => w.id === walletId)) setWalletId('');");
    expect(activity).toContain('const wallets = useData((db) => walletsView(db, true));');
    // The wallets are read once; the names come from that list.
    expect(activity.match(/walletsView\(/g)).toHaveLength(1);
    expect(activity).toContain('for (const w of wallets) m.set(w.id, String(w.name));');
    expect(fn(screen, 'DayList')).toContain('const groups = dayGroups(a.found, shown, a.today, a.walletId || undefined);');
    // The dates-only rows stay the charts' source: Top spending covers the chosen dates and every wallet and type.
    expect(activity).toMatch(/listRows\(\s*db,\s*'transactions',\s*sql`deleted_at IS NULL\$\{from \?/);
    expect(activity).not.toMatch(/sql`[^`]*wallet_id/);
    expect(screen).toContain("const top = topCategories(flowRows(inRange as never), 'expense', (id) => names.get(id));");
  });

  it('the filter card shows Wallet and Type with the web\x27s choices and words, then "Clear filters" at the bottom right', () => {
    const filters = fn(screen, 'ActivityFilters');
    expect(filters).toMatch(
      /<RowPicker label="Wallet" rows=\{a\.wallets\} none=\{ALL_WALLETS\} value=\{a\.walletId\} onChange=\{a\.setWalletId\} \/>\s*<Choice label="Type" options=\{TRANSACTION_TYPE_OPTIONS\} value=\{a\.kind\} onChange=\{a\.setKind\} \/>\s*<ClearFilters shown=\{a\.changed\} onClear=\{a\.clearFilters\} \/>\s*<\/Card>/,
    );
    expect(ALL_WALLETS).toBe('All wallets');
    expect(fn(screen, 'ClearFilters')).toMatch(
      /if \(!shown\) return null;\s*return \(\s*<View style=\{\{ alignItems: 'flex-end' \}\}>\s*<Button title="Clear filters" kind="ghost" small onPress=\{onClear\} \/>\s*<\/View>\s*\);/,
    );
    // Nothing found for a wallet or a type is not about the dates: the web's words.
    expect(screen.match(/'No transactions for this choice\.'/g)).toHaveLength(2);
    expect(screen).not.toContain('No entries for these dates.');
  });
});

describe('"View all", Activity\x27s memory and "Clear filters" carry all four filters', () => {
  it('"View all" and All transactions take the wallet and the type too; a new choice starts at the top', () => {
    expect(screen).toContain("nav.push({ name: 'allTransactions', period: a.period, query: a.query, walletId: a.walletId, kind: a.kind })");
    expect(fn(screen, 'AllTransactionsScreen')).toContain('const choice = `${a.period.mode}|${a.from ?? \'\'}|${a.to ?? \'\'}|${a.query}|${a.walletId}|${a.kind}`;');
  });

  it('Activity remembers them, and "Clear filters" puts all four back to the start (the memory is emptied, so Activity follows today again)', () => {
    const keep = fn(screen, 'useKeepActivity');
    expect(keep).toContain('keepActivity(userId, a.filters, a.today);');
    expect(keep).toContain('}, [userId, periodKey, a.query, a.walletId, a.kind]);');
    // The memory itself: kept per user, emptied when the filters are back at the start.
    const choice = { ...defaultTransactionFilters('2026-12-29'), walletId: 'w-1', kind: 'cost' as const };
    rememberActivity('u-clear', choice);
    rememberActivity('u-other-clear', choice);
    expect(rememberedActivity('u-clear')).toEqual(choice);
    forgetActivity('u-clear');
    expect(rememberedActivity('u-clear')).toBeNull();
    expect(rememberedActivity('u-other-clear')).toEqual(choice);
    const activity = fn(screen, 'useActivity');
    expect(activity).toContain('const changed = transactionFiltersChanged(filters, today);');
    expect(activity).toMatch(
      /const clearFilters = \(\) => \{\s*const first = defaultTransactionFilters\(today\);\s*setWalletId\(first\.walletId\);\s*setKind\(first\.kind\);\s*setPeriod\(first\.period\);\s*setQuery\(first\.query\);\s*\};/,
    );
    // Both screens draw the same filter card.
    expect(screen.match(/<ActivityFilters a=\{a\} \/>/g)).toHaveLength(2);
  });

  it('the Loans list has "Clear filters" at the bottom right of its filter card too; its memory follows', () => {
    const list = fn(loansScreen, 'LoansScreen');
    expect(list).toContain('const changed = loanFiltersChanged({ query, period, type, status }, today);');
    expect(list).toMatch(
      /const clearFilters = \(\) => \{\s*const first = defaultLoanFilters\(today\);\s*setQuery\(first\.query\);\s*setPeriod\(first\.period\);\s*setType\(first\.type\);\s*setStatus\(first\.status\);\s*\};/,
    );
    expect(list).toMatch(/<Choice label="Status" options=\{STATUSES\} value=\{status\} onChange=\{setStatus\} \/>\s*<ClearFilters shown=\{changed\} onClear=\{clearFilters\} \/>\s*<\/Card>/);
    expect(list).toContain('rememberLoanFilters(userId, { query, period, type, status });');
  });
});

describe('P14: Back from All transactions shows Activity with the filters as they were there (the web\x27s "Back to Transactions")', () => {
  // Activity's first drawing, as TransactionsScreen does it.
  const activityStart = (userId: string, today: string) => rememberedActivity(userId) ?? defaultTransactionFilters(today);

  it('one rule for both screens: filters that differ from the start are kept, filters back at the start are forgotten', () => {
    const today = '2026-12-29';
    const changed = { ...defaultTransactionFilters(today), walletId: 'w-1' };
    keepActivity('u-p14-rule', changed, today);
    expect(rememberedActivity('u-p14-rule')).toEqual(changed);
    keepActivity('u-p14-rule', defaultTransactionFilters(today), today);
    expect(rememberedActivity('u-p14-rule')).toBeNull();
    // A field the period's mode does not use is not a change (the same test that shows "Clear filters").
    keepActivity('u-p14-rule', { ...defaultTransactionFilters(today), period: { ...defaultTransactionFilters(today).period, from: '2026-01-01' } }, today);
    expect(rememberedActivity('u-p14-rule')).toBeNull();
    // A search of spaces only is no search.
    keepActivity('u-p14-rule', { ...defaultTransactionFilters(today), query: '   ' }, today);
    expect(rememberedActivity('u-p14-rule')).toBeNull();
  });

  it('dates, search, wallet and type changed on All transactions are what Activity starts from after Back', () => {
    const today = '2026-12-29';
    // Activity: a wallet picked, then "View all" carries the filters over.
    const onActivity = { ...defaultTransactionFilters(today), walletId: 'w-1' };
    keepActivity('u-p14-back', onActivity, today);
    const carried = activityStart('u-p14-back', today);
    expect(carried).toEqual(onActivity);
    // All transactions: every filter changed there.
    const onAll = { period: { mode: 'year' as const, year: '2025' }, query: 'rice', walletId: 'w-2', kind: 'income' as const };
    keepActivity('u-p14-back', onAll, today);
    // Back (either way): Activity is drawn anew and starts from what All transactions had.
    expect(activityStart('u-p14-back', today)).toEqual(onAll);
  });

  it('"Clear filters" on All transactions: Activity starts from the start after Back, and follows today', () => {
    keepActivity('u-p14-clear', { ...defaultTransactionFilters('2026-12-29'), kind: 'cost' }, '2026-12-29');
    keepActivity('u-p14-clear', defaultTransactionFilters('2026-12-29'), '2026-12-29');
    expect(rememberedActivity('u-p14-clear')).toBeNull();
    expect(activityStart('u-p14-clear', '2026-12-29')).toEqual(defaultTransactionFilters('2026-12-29'));
    // Nothing is pinned: a later day starts from that day's month.
    expect(activityStart('u-p14-clear', '2027-01-02').period).toMatchObject({ mode: 'month', month: '2027-01' });
  });

  it('both screens keep the memory the same way; All transactions knows whose memory it is', () => {
    const keep = fn(screen, 'useKeepActivity');
    // Only what the user changed: the first drawing writes nothing.
    expect(keep).toMatch(/if \(firstRun\.current\) \{\s*firstRun\.current = false;\s*return;\s*\}\s*keepActivity\(userId, a\.filters, a\.today\);/);
    expect(keep).toContain('}, [userId, periodKey, a.query, a.walletId, a.kind]);');
    const activity = fn(screen, 'TransactionsScreen');
    expect(activity).toMatch(/const a = useActivity\(start\);\s*useKeepActivity\(userId, a\);/);
    const all = fn(screen, 'AllTransactionsScreen');
    expect(all).toContain('const { userId } = usePhone();');
    expect(all).toMatch(/const a = useActivity\(start\);\s*useKeepActivity\(userId, a\);/);
    // No second copy of the rule anywhere on the screen.
    expect(screen).not.toMatch(/rememberActivity\(|forgetActivity\(/);
    expect(screen.match(/useKeepActivity\(userId, a\);/g)).toHaveLength(2);
    // "View all" still carries the filters forward.
    expect(fn(screen, 'TransactionsScreen')).toContain("nav.push({ name: 'allTransactions', period: a.period, query: a.query, walletId: a.walletId, kind: a.kind })");
  });

  it('the Back button and Android\x27s back button both close All transactions, so Activity is drawn anew and reads the memory', () => {
    expect(fn(screen, 'AllTransactionsScreen')).toContain('<Button title="Back" kind="ghost" small onPress={nav.back} />');
    const nav = code('src/state/nav.tsx');
    expect(nav).toContain("BackHandler.addEventListener('hardwareBackPress', back)");
    expect(nav).toMatch(/if \(stack\.length > 0\) \{\s*setStack\(\(s\) => s\.slice\(0, -1\)\);\s*return true;/);
    // Only the top screen is drawn: with the stack empty, Activity comes back as a new TransactionsScreen.
    const app = code('App.tsx');
    expect(app).toMatch(/function screenFor\(tab: Tab, top: Route \| undefined\): ReactNode \{\s*if \(top\) \{/);
    expect(app).toMatch(/case 'activity':\s*return <TransactionsScreen \/>;/);
    expect(app).toContain('<View style={{ flex: 1 }}>{screenFor(nav.tab, top)}</View>');
    expect(fn(screen, 'TransactionsScreen')).toContain('const [start] = useState(() => rememberedActivity(userId) ?? defaultTransactionFilters(todayLocal()));');
  });
});

describe('P12: the phone\x27s chart and tile notes never show dates that cannot be used', () => {
  it('the totals card\x27s dates come from totalsDates, which says nothing while the dates are unfinished or wrong', () => {
    expect(fn(screen, 'ActivityTotals')).toContain('const dates = totalsDates(a.period);');
    expect(totalsDates({ mode: 'day', day: '' })).toBe('');
    expect(totalsDates({ mode: 'month', month: '' })).toBe('');
    expect(totalsDates({ mode: 'range', from: '2026-12-20', to: '2026-12-10' })).toBe('');
    expect(totalsDates({ mode: 'all' })).toBe('All time');
  });

  it('the chart notes name no dates at all ("the chosen dates", "the period\x27s end"), so there is nothing to hide', () => {
    const notes = [...screen.matchAll(/<ChartCard title="[^"]+" note=(\{[^}]*\}|"[^"]*")/g)].map((m) => m[1]!);
    expect(notes).toEqual([
      '"Six months up to the period\'s end, all wallets. Transfers are not counted; their costs are."',
      '"Expense categories and costs (fees), in the chosen dates, all wallets."',
    ]);
    for (const n of notes) expect(n).not.toMatch(/All time|\d{4}|describeRange|totalsDates/);
  });
});
