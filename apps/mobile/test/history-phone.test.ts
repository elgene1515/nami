// History by day on the phone (2026-12-26): Activity's latest 20 with "View
// all transactions (N)", the All transactions screen on top (Android back
// returns) with the dates and search carried over, loading as you scroll to
// every match, and the day headers as real tap targets. No phone here: the
// helpers are run and the screens' source is checked for what the user sees.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HISTORY_LATEST, dayGroups, loadMore, type DayEntry } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { rememberActivity, rememberedActivity } from '../src/state/activityMemory';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const screen = code('src/screens/Transactions.tsx');

describe('Activity: the latest 20 and "View all transactions (N)"', () => {
  it('lists the latest 20 matches in day groups; "View all" only when more match', () => {
    expect(HISTORY_LATEST).toBe(20);
    expect(screen).toContain('const latest = a.found.slice(0, HISTORY_LATEST);');
    expect(screen).toContain('<DayList a={a} shown={latest} onEdit={setEditing} />');
    expect(screen).toMatch(/\{showsViewAll\(a\.found\.length\) \? \(/);
    expect(screen).toContain('title={`View all transactions (${a.found.length})`}');
  });

  it('"View all" opens All transactions with the same dates and search (and wallet and type, 2026-12-29)', () => {
    expect(screen).toContain("onPress={() => nav.push({ name: 'allTransactions', period: a.period, query: a.query, walletId: a.walletId, kind: a.kind })}");
    expect(screen).toMatch(
      /export function AllTransactionsScreen\(\{ period, query, walletId, kind \}: ActivityChoice\) \{[\s\S]*?const \[start\] = useState<ActivityChoice>\(\(\) => \(\{ period, query, walletId, kind \}\)\);\s*const a = useActivity\(start\);/,
    );
  });
});

describe('Back from All transactions keeps Activity\x27s dates and search (garp S2)', () => {
  it('Activity remembers its choice per user while the app runs, and starts from it when drawn again', () => {
    const choice = { period: { mode: 'year' as const, year: '2025' }, query: 'rice', walletId: '', kind: '' as const };
    expect(rememberedActivity('u-s2')).toBeNull();
    rememberActivity('u-s2', choice);
    // "View all" draws All transactions in Activity\x27s place; Back draws Activity again, which reads this.
    expect(rememberedActivity('u-s2')).toEqual(choice);
    // Another user on this phone starts fresh.
    expect(rememberedActivity('u-other')).toBeNull();
  });

  it('the screen starts from it and keeps it up to date', () => {
    expect(screen).toContain('const [start] = useState(() => rememberedActivity(userId) ?? defaultTransactionFilters(todayLocal()));');
    // Kept by the shared rule (P14, 2026-12-29: All transactions keeps it too; see filters-phone.test.ts).
    expect(screen).toMatch(/const a = useActivity\(start\);\s*useKeepActivity\(userId, a\);\s*const \{ period, today, inRange, names \} = a;/);
    expect(screen).toContain('keepActivity(userId, a.filters, a.today);');
  });
});

describe('All transactions: on top of Activity, Back returns', () => {
  it('is a detail screen on the stack: Back and Android\'s back button close it', () => {
    const nav = code('src/state/nav.tsx');
    expect(nav).toContain("{ name: 'allTransactions'; period: Period; query: string; walletId: string; kind: TransactionTypeFilter }");
    expect(nav).toMatch(/if \(stack\.length > 0\) \{\s*setStack\(\(s\) => s\.slice\(0, -1\)\);\s*return true;/);
    expect(nav).toContain("BackHandler.addEventListener('hardwareBackPress', back)");
    expect(code('App.tsx')).toMatch(/case 'allTransactions':\s*return <AllTransactionsScreen period=\{top\.period\} query=\{top\.query\} walletId=\{top\.walletId\} kind=\{top\.kind\} \/>;/);
    expect(screen).toContain('<Screen title="All transactions" right={<Button title="Back" kind="ghost" small onPress={nav.back} />} onEndReached={more}>');
  });

  it('loads more as you scroll until every match shows, no cap', () => {
    let shown = 50;
    const total = 123;
    while (shown < total) shown = loadMore(shown, total, 50);
    expect(shown).toBe(total);
    expect(loadMore(100, 123, 50)).toBe(123);
    expect(loadMore(123, 123, 50)).toBe(123);
    expect(screen).toContain('export const HISTORY_STEP = 50;');
    // One step per drawing: scroll events that come before the re-draw add nothing more.
    expect(screen).toMatch(/if \(stepping\.current \|\| shown >= a\.found\.length\) return;\s*stepping\.current = true;\s*setShown\(\(n\) => loadMore\(n, a\.found\.length, HISTORY_STEP\)\);/);
    expect(screen).toContain('<DayList a={a} shown={a.found.slice(0, shown)} onEdit={setEditing} />');
  });

  it('a day the loaded part splits keeps its whole-day number (as on the web)', () => {
    let n = 0;
    const rows: DayEntry[] = Array.from({ length: 60 }, (_, i) => ({
      id: `t${++n}`,
      occurred_on: `2026-12-${String(26 - Math.floor(i / 7)).padStart(2, '0')}`,
      kind: 'expense',
      wallet_id: 'cash',
      amount_minor: 100,
      cost_minor: 0,
    }));
    const g = dayGroups(rows, rows.slice(0, 50), '2026-12-26');
    const last = g[g.length - 1]!;
    expect(last.count).toBe(7);
    expect(last.rows.length).toBe(1);
  });
});

describe('the day headers: real tap targets that fold', () => {
  it('a header is a button with its expanded state; a tap folds or opens the day; folded days draw no rows', () => {
    expect(screen).toContain('onPress={() => dayFolds.toggle(foldKey, openByDefault)}');
    expect(screen).toContain('const foldKey = `${userId} ${g.date}`;');
    // The net shows its colour by sign, as on the web.
    expect(screen).toContain("<Money minor={g.net} sign={g.net > 0 ? 'pos' : g.net < 0 ? 'neg' : undefined} />");
    expect(screen).toContain('accessibilityRole="button"');
    expect(screen).toContain('accessibilityState={{ expanded: open }}');
    // The spoken label has the day, the count and the net (garp M2).
    expect(screen).toContain("accessibilityLabel={`${label}, ${count}, net ${g.net === null ? 'too large to show' : peso(g.net)}`}");
    expect(screen).toMatch(/\{open\s*\? g\.rows\.map\(/);
    expect(screen).toContain('const recent = useMemo(() => recentDays(a.found), [a.found]);');
  });

  it('at least 44 points tall, and nothing laid on top (no absolute position or z-index)', () => {
    const height = Number(/export const DAY_HEAD_MIN_HEIGHT = (\d+);/.exec(screen)![1]);
    expect(height).toBeGreaterThanOrEqual(44);
    const style = /dayHead: \{([^}]*)\}/.exec(screen)![1]!;
    expect(style).toContain('minHeight: DAY_HEAD_MIN_HEIGHT');
    expect(style).not.toMatch(/position|zIndex/);
  });

  it('"Today" and "Yesterday" move on when the app comes back after midnight', () => {
    expect(screen).toContain("AppState.addEventListener('change', (state) => state === 'active' && refresh())");
    expect(screen).toContain('const today = useToday();');
  });
});
