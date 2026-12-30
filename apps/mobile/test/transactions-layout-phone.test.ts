// Activity's layout on the phone (2026-12-28): the filter card holds only the
// filters (the wallet, the type and "Clear filters" too since 2026-12-29);
// the dates (in Activity's own words), "N found" and In / Out /
// Costs (or the too-large message) sit in their own card under it, on
// Activity and on All transactions; the spending limits come first inside
// Charts whenever it is open, with a note that they keep their own window;
// Home's limits open Activity with Charts open. No phone here: the date
// wording is run, and the screens' source is checked for the rest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOLD_IDS, LIMITS_OWN_WINDOW_TEXT, isFolded, withFold, type Period } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { periodTitle, totalsDates } from '../src/ui/format';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const screen = code('src/screens/Transactions.tsx');
const home = code('src/screens/Home.tsx');
const limits = code('src/screens/Limits.tsx');
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};
const P = (patch: Partial<Period>): Period => ({ mode: 'all', year: '2026', month: '2026-12', day: '2026-12-28', from: '', to: '', ...patch });

describe('the dates the totals cover, in Activity\x27s words', () => {
  it('a year, a month or a day as the ‹ › stepper says it; All as "All time"', () => {
    expect(totalsDates(P({ mode: 'all' }))).toBe('All time');
    expect(totalsDates(P({ mode: 'year', year: '2026' }))).toBe('2026');
    expect(totalsDates(P({ mode: 'month', month: '2026-12' }))).toBe('December 2026');
    expect(totalsDates(P({ mode: 'day', day: '2026-12-05' }))).toBe('Dec 5, 2026');
    for (const p of [P({ mode: 'year' }), P({ mode: 'month', month: '2026-02' }), P({ mode: 'day', day: '2026-01-31' })]) {
      expect(totalsDates(p), p.mode).toBe(periodTitle(p));
    }
  });

  it('a range in words, with either end open', () => {
    expect(totalsDates(P({ mode: 'range', from: '2026-12-01', to: '2026-12-31' }))).toBe('Dec 1, 2026 to Dec 31, 2026');
    expect(totalsDates(P({ mode: 'range', from: '2026-12-24', to: '2026-12-24' }))).toBe('Dec 24, 2026');
    expect(totalsDates(P({ mode: 'range', from: '2026-12-01', to: '' }))).toBe('From Dec 1, 2026');
    expect(totalsDates(P({ mode: 'range', from: '', to: '2026-12-31' }))).toBe('Up to Dec 31, 2026');
    expect(totalsDates(P({ mode: 'range', from: '', to: '' }))).toBe('All time');
  });

  it('nothing while the dates are wrong (the filter card says why)', () => {
    expect(totalsDates(P({ mode: 'range', from: '2026-12-31', to: '2026-12-01' }))).toBe('');
    expect(totalsDates(P({ mode: 'month', month: '' }))).toBe('');
    expect(totalsDates(P({ mode: 'day', day: '2026-02-30' }))).toBe('');
    expect(totalsDates(P({ mode: 'year', year: '26' }))).toBe('');
  });

  it('the stepper still uses the same title (moved to ui/format.ts)', () => {
    expect(screen).toContain("import { peso, periodTitle, totalsDates } from '../ui/format';");
    expect(screen).toContain('{periodTitle(period)}');
    expect(screen).not.toMatch(/function periodTitle\(/);
  });
});

describe('the filter card and the totals card', () => {
  const filters = fn(screen, 'ActivityFilters');
  const totals = fn(screen, 'ActivityTotals');

  it('the filter card holds the search, the dates and their warning, the wallet, the type and "Clear filters", in that order, and nothing else', () => {
    const order = [
      '<SearchBox label="Search transactions"',
      '<PeriodPicker period={period} setPeriod={setPeriod} />',
      '{a.range.ok ? null : <Notice kind="warn">{a.range.error}</Notice>}',
      '<RowPicker label="Wallet" rows={a.wallets} none={ALL_WALLETS} value={a.walletId} onChange={a.setWalletId} />',
      '<Choice label="Type" options={TRANSACTION_TYPE_OPTIONS} value={a.kind} onChange={a.setKind} />',
      '<ClearFilters shown={a.changed} onClear={a.clearFilters} />',
    ].map((s) => filters.indexOf(s));
    expect(order).not.toContain(-1);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    // Everything the card draws, in order (Gap is the space under the search): no totals, no other control.
    const inCard = /<Card style=\{\{ padding: 12 \}\}>([\s\S]*?)<\/Card>/.exec(filters);
    if (!inCard) throw new Error('the filter card <Card style={{ padding: 12 }}> was not found in ActivityFilters');
    const card = inCard[1]!;
    expect([...card.matchAll(/<([A-Z]\w*)/g)].map((m) => m[1])).toEqual(['SearchBox', 'Gap', 'PeriodPicker', 'Notice', 'RowPicker', 'Choice', 'ClearFilters']);
    expect(filters).not.toMatch(/found|Money|tooLarge|'In '|'Out '|'Costs '/);
  });

  it('the totals card: the dates, "N found" while searching, In, Out and Costs (or the too-large message), in that order, on one wrapping line', () => {
    expect(totals).toContain('const dates = totalsDates(a.period);');
    expect(totals).toContain("<View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}>");
    const order = ['{dates}', '`${a.found.length} found`', "{'In '}", "{'Out '}", "{'Costs '}"].map((s) => totals.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(totals.indexOf('{dates}')).toBeLessThan(totals.indexOf('A total is too large to show exactly.'));
    // The dates may wrap inside themselves on a narrow phone; amounts keep their own width.
    expect(totals).toMatch(/\{dates \? \(\s*<T muted style=\{\{ flexShrink: 1 \}\}>\s*\{dates\}\s*<\/T>\s*\) : null\}/);
    expect(totals).toContain('<Money minor={a.income} sign="pos" />');
    expect(totals).toContain('<Money minor={a.expense} sign="neg" />');
    expect(totals).toContain('<Money minor={a.costs} sign="neg" />');
    expect(totals).toContain('{a.tooLarge ? (');
  });

  it('both screens: the totals card right under the filters', () => {
    expect(screen.match(/<ActivityFilters a=\{a\} \/>\s*<ActivityTotals a=\{a\} \/>/g)).toHaveLength(2);
    expect(screen.match(/<ActivityTotals a=\{a\} \/>/g)).toHaveLength(2);
  });
});

describe('the spending limits come first inside Charts', () => {
  const activity = fn(screen, 'TransactionsScreen');

  it('whenever Charts is open, before the charts and whatever the chart data does', () => {
    expect(screen.match(/<LimitsCard /g)).toHaveLength(1);
    // ({} is what is left of the JSX comment above it.)
    expect(activity).toMatch(
      /<FoldTitle title="Charts" open=\{chartsOpen\} onToggle=\{setChartsOpen\} \/>\s*(\{\}\s*)?\{chartsOpen \? <LimitsCard editable note=\{LIMITS_OWN_WINDOW_TEXT\} \/> : null\}\s*\{chartsOpen && chartData === 'too large' \?/,
    );
    expect(activity.indexOf('<LimitsCard')).toBeLessThan(activity.indexOf('Income, expenses and costs'));
    // Nothing between the totals card and Charts any more; All transactions has no limits.
    expect(activity).toMatch(/<ActivityTotals a=\{a\} \/>\s*<FoldTitle title="Charts"/);
    expect(fn(screen, 'AllTransactionsScreen')).not.toContain('LimitsCard');
  });

  it('says there that the limits keep their own window; Home\x27s card does not', () => {
    expect(LIMITS_OWN_WINDOW_TEXT).toBe('Each limit counts its own day, week, month, year or dates, not the filters above.');
    expect(limits).toContain('{note ? `${LIMIT_NOTE} ${note}` : LIMIT_NOTE}');
    expect(home).toContain('<LimitsCard onOpen={openLimits} />');
    expect(home).not.toContain('LIMITS_OWN_WINDOW_TEXT');
  });

  it('room under "Add limit": the note sits 8 below the header row (with or without the button)', () => {
    expect(limits).toMatch(/<\/View>\s*(\{\}\s*)?<Text style=\{\{ color: c\.muted, fontSize: 13, marginTop: 8 \}\}>\{note \?/);
    expect(limits).not.toContain('marginTop: 2 }}>{');
  });
});

describe('Home\x27s limits open Activity with Charts open', () => {
  it('Home opens the Charts section, then switches to Activity', () => {
    expect(home).toContain('const [, setChartsOpen] = useFold(FOLD_IDS.transactionsCharts);');
    expect(home).toMatch(/const openLimits = \(\) => \{\s*setChartsOpen\(true\);\s*nav\.setTab\('activity'\);\s*\};/);
    expect(home).not.toContain("<LimitsCard onOpen={() => nav.setTab('activity')} />");
    // Recent activity's "All" still just switches tabs.
    expect(home).toContain("<Button title=\"All\" kind=\"ghost\" small onPress={() => nav.setTab('activity')} />");
  });

  it('opening Charts unfolds only Charts (History and the Wallets sections keep their state)', () => {
    const folded = withFold(withFold(withFold({}, FOLD_IDS.transactionsCharts, true), FOLD_IDS.transactionsHistory, true), FOLD_IDS.walletsList, true);
    // useFold's setter: open = setFold(id, !open).
    const after = withFold(folded, FOLD_IDS.transactionsCharts, false);
    expect(isFolded(after, FOLD_IDS.transactionsCharts)).toBe(false);
    expect(isFolded(after, FOLD_IDS.transactionsHistory)).toBe(true);
    expect(isFolded(after, FOLD_IDS.walletsList)).toBe(true);
    expect(code('src/ui/kit.tsx')).toContain('return [!(ctx && isFolded(ctx.folds, id)), (open) => ctx?.setFold(id, !open)];');
  });
});
