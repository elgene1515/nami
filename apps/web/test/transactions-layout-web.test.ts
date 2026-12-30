// Transactions layout on the web (2026-12-28): the dates, "N found" and the
// In / Out / Costs totals in their own box under the filters (the tab and All
// transactions), the spending limits first inside Charts with a note that
// they keep their own window, and Home's limits opening Transactions with
// Charts open. No browser here: the fold switch is drawn with
// react-dom/server, and the page source and styles.css are checked for the rest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOLD_IDS, LIMITS_OWN_WINDOW_TEXT, WEEK_START_TEXT, periodRange } from '@nami/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Fold, useFold } from '../src/fold';
import { HistoryTotals } from '../src/screens/Transactions';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const tx = code('screens/Transactions.tsx');
const home = code('screens/Home.tsx');
const limits = code('screens/Limits.tsx');
const css = code('styles.css');
const fn = (src: string, name: string) => new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`).exec(src)![0];

describe('the totals box', () => {
  const totals = fn(tx, 'HistoryTotals');

  it('the dates, "N found" while searching, In, Out and Costs, in that order, in one box', () => {
    expect(totals).toContain('<div className="totals-box">');
    // The dates: the range in words, or "All time" (describeRange), only while the dates can be used (2026-12-29).
    expect(totals).toContain('{h.range.ok ? <span className="muted">{describeRange(h.from, h.to)}</span> : null}');
    const order = ['describeRange(h.from, h.to)', '`${h.found.length} found`', 'In <Money minor={h.totals.income}', 'Out <Money minor={h.totals.expense}', 'Costs <Money minor={h.totals.cost}'].map((s) => totals.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(totals).toContain("{h.query.trim() ? <span className=\"muted total\">{`${h.found.length} found`}</span> : null}");
    expect(totals.match(/<span className="total">/g)).toHaveLength(3);
  });

  it('shows the dates only while they can be used, as the phone does: never "All time" beside the zeros of an unfinished range (2026-12-29)', () => {
    const zero = { income: 0, expense: 0, cost: 0 };
    const box = (h: Record<string, unknown>) =>
      renderToStaticMarkup(createElement(HistoryTotals, { h: { query: '', found: [], totals: zero, from: undefined, to: undefined, ...h } as never }));
    // A month or day not picked yet, or a range ending before it starts: no dates, the totals still there.
    const unpicked = periodRange({ mode: 'day', day: '' });
    const wrong = periodRange({ mode: 'range', from: '2026-12-20', to: '2026-12-10' });
    for (const range of [unpicked, periodRange({ mode: 'month', month: '' }), wrong]) {
      expect(range.ok).toBe(false);
      const html = box({ range });
      expect(html).not.toContain('All time');
      expect(html).not.toContain('<span class="muted">');
      expect(html).toMatch(/In <span class="money +pos">₱0\.00<\/span>/);
    }
    // All dates: "All time". An open range: from its start. A month: its dates. A day: that day.
    expect(box({ range: periodRange({ mode: 'all' }) })).toContain('<span class="muted">All time</span>');
    expect(box({ range: periodRange({ mode: 'range', from: '2026-12-10', to: '' }), from: '2026-12-10' })).toContain('<span class="muted">From Dec 10, 2026</span>');
    expect(box({ range: { ok: true, from: '2026-12-01', to: '2026-12-31' }, from: '2026-12-01', to: '2026-12-31' })).toContain(
      '<span class="muted">Dec 1, 2026 to Dec 31, 2026</span>',
    );
    expect(box({ range: { ok: true, from: '2026-12-22', to: '2026-12-22' }, from: '2026-12-22', to: '2026-12-22' })).toContain('<span class="muted">Dec 22, 2026</span>');
  });

  it('sits right under the filters on the tab and on All transactions', () => {
    expect(tx.match(/<HistoryFiltersBar h=\{h\} \/>\s*<HistoryTotals h=\{h\} \/>/g)).toHaveLength(2);
    expect(tx.match(/<HistoryTotals h=\{h\} \/>/g)).toHaveLength(2);
  });

  it('is a card on one line; on a narrow screen it wraps, the dates first, and an amount stays whole', () => {
    const box = /\.totals-box \{([^}]*)\}/.exec(css)![1]!;
    expect(box).toMatch(/display: flex;/);
    expect(box).toMatch(/flex-wrap: wrap;/);
    expect(box).toMatch(/background: var\(--panel\);/);
    expect(box).toMatch(/border: 1px solid var\(--line\);/);
    expect(box).toMatch(/border-radius: var\(--radius\);/);
    expect(box).toMatch(/box-shadow: var\(--shadow\);/);
    expect(box).not.toMatch(/\border:|row-reverse|overflow/);
    expect(css).toMatch(/\.totals-box > \.total \{\s*white-space: nowrap;\s*\}/);
    expect(css).toMatch(/\.money \{\s*font-variant-numeric: tabular-nums;\s*white-space: nowrap;\s*\}/);
    // The old loose line is gone.
    expect(css).not.toContain('.totals.small');
    expect(tx).not.toContain('totals small');
  });
});

describe('the spending limits come first inside Charts', () => {
  const charts = /<Fold id=\{FOLD_IDS\.transactionsCharts\}[\s\S]*?<\/Fold>/.exec(tx)![0];

  it('only inside Charts, before the chart cards and whatever the chart data does', () => {
    expect(tx.match(/<LimitsSection /g)).toHaveLength(1);
    // ({} is what is left of the JSX comment above it.)
    expect(charts).toMatch(/title=\{<h2>Charts<\/h2>\}>\s*(\{\}\s*)?<LimitsSection editable note=\{LIMITS_OWN_WINDOW_TEXT\} \/>\s*\{chartsTooLarge \?/);
    // Not inside the chart grid, and not behind the chart data's own checks.
    const before = charts.slice(0, charts.indexOf('<LimitsSection'));
    expect(before).not.toMatch(/charts \?|flow\.|chartsTooLarge|className="dash/);
    expect(charts.indexOf('<LimitsSection')).toBeLessThan(charts.indexOf('Income, expenses and costs'));
    expect(charts.indexOf('<LimitsSection')).toBeLessThan(charts.indexOf('Top spending'));
    // Nothing between the totals and Charts any more.
    expect(tx).toMatch(/<HistoryTotals h=\{h\} \/>\s*<Fold id=\{FOLD_IDS\.transactionsCharts\}/);
  });

  it('says there that the limits keep their own window; Home\x27s card does not', () => {
    expect(LIMITS_OWN_WINDOW_TEXT).toBe('Each limit counts its own day, week, month, year or dates, not the filters above.');
    expect(limits).toContain('<p className="muted small">{note ? `${LIMIT_NOTE} ${note}` : LIMIT_NOTE}</p>');
    expect(home).toContain('<LimitsSection className="span-2" onOpen={openLimits} />');
    expect(home).not.toContain('LIMITS_OWN_WINDOW_TEXT');
    // The usual note is unchanged.
    expect(code('charts.tsx')).toContain('export const LIMIT_NOTE = `Spending = expenses plus every cost (fee). ${WEEK_START_TEXT}`;');
    expect(WEEK_START_TEXT).toBe('Weeks run Monday to Sunday.');
  });

  it('room under "Add limit": the header row keeps 0.5rem below it, and the note is not pulled up into it', () => {
    expect(css).toMatch(/\.limits-head \{\s*display: flex;\s*align-items: center;\s*justify-content: space-between;\s*gap: 0\.5rem;\s*margin-bottom: 0\.5rem;\s*\}/);
    // The chart cards pull a note up under their heading; under the limits' header row it stays put.
    expect(css).toMatch(/\.chart-card > p\.muted \{\s*margin-top: -0\.3rem;\s*\}/);
    expect(css).toMatch(/\.limits > \.limits-head \+ p\.muted \{\s*margin-top: 0;\s*\}/);
    expect(css.indexOf('.limits > .limits-head + p.muted')).toBeGreaterThan(css.indexOf('.chart-card > p.muted'));
    // The note comes right after the header row, with or without the button (Home's card has none).
    expect(limits).toMatch(/<\/div>\s*<p className="muted small">\{note \?/);
  });
});

describe('Home\x27s limits open Transactions with Charts open', () => {
  it('Home opens the Charts section, then goes to Transactions', () => {
    expect(home).toContain('const [, setChartsOpen] = useFold(FOLD_IDS.transactionsCharts);');
    expect(home).toMatch(/const openLimits = \(\) => \{\s*setChartsOpen\(true\);\s*window\.location\.hash = '#\/transactions';\s*\};/);
    expect(home).not.toContain("onOpen={() => (window.location.hash = '#/transactions')}");
  });

  it('with Charts folded on this browser, that opens it for the Transactions page; History stays as it was', () => {
    let setCharts: (open: boolean) => void = () => {};
    let setHistory: (open: boolean) => void = () => {};
    const Grab = () => {
      [, setCharts] = useFold(FOLD_IDS.transactionsCharts);
      [, setHistory] = useFold(FOLD_IDS.transactionsHistory);
      return null;
    };
    const page = () =>
      renderToStaticMarkup(
        createElement('div', null, [
          createElement(Fold, { key: 'c', id: FOLD_IDS.transactionsCharts, title: 'Charts', children: 'limits' }),
          createElement(Fold, { key: 'h', id: FOLD_IDS.transactionsHistory, title: 'History', children: 'days' }),
        ]),
      );
    renderToStaticMarkup(createElement(Grab));
    // The user folded both sections earlier.
    setCharts(false);
    setHistory(false);
    expect(page()).toBe('<div><details class="fold "><summary>Charts</summary>limits</details><details class="fold "><summary>History</summary>days</details></div>');
    // What Home does on a click.
    renderToStaticMarkup(createElement(Grab));
    setCharts(true);
    expect(page()).toBe('<div><details class="fold " open=""><summary>Charts</summary>limits</details><details class="fold "><summary>History</summary>days</details></div>');
  });
});
