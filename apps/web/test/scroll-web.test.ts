// Narrow screens (2026-12-26): Home's six-month chart and table and Recent
// activity, and each History day's rows, scroll sideways inside their card;
// the page itself never does. The boxes are drawn to HTML here
// (react-dom/server, no browser) to see what the user sees: what is inside a
// scrolling box and what stays outside it (the legend, the day header). The
// decisions (overflowing, the fades, the keyboard stop, the newest month in
// view) are plain functions, run here; the styles are checked for the rest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MonthFlow } from '@nami/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FlowColumns } from '../src/charts';
import { NO_EDGES, endScrollLeft, regionProps, sameEdges, scrollEdges, shouldPlaceAtEnd } from '../src/lib/scrollx';
import { ScrollX } from '../src/ui';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const css = code('src/styles.css');
/** Every rule as [selector, body] (rules inside @media come out on their own). */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as const);
const rule = (selector: string) => {
  const found = rules.filter(([sel]) => sel === selector);
  expect(found, selector).toHaveLength(1);
  return found[0]![1];
};

const months: MonthFlow[] = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((month, i) => ({
  month,
  income_minor: 1_250_000_00 + i,
  expense_minor: 980_000_00,
  cost_minor: 1_500_00,
}));

describe('where a box stands (plain functions)', () => {
  it('a box that fits does not scroll: no fade, no keyboard stop', () => {
    expect(scrollEdges(0, 300, 300)).toEqual(NO_EDGES);
    expect(scrollEdges(0, 301, 300)).toEqual(NO_EDGES); // 1px of rounding is not scrolling
    expect(regionProps(scrollEdges(0, 300, 300), 'Recent activity')).toEqual({});
  });

  it('wider than the box: a fade on each side with more to see', () => {
    expect(scrollEdges(0, 480, 300)).toEqual({ overflows: true, left: false, right: true }); // at the start
    expect(scrollEdges(90, 480, 300)).toEqual({ overflows: true, left: true, right: true }); // in the middle
    expect(scrollEdges(180, 480, 300)).toEqual({ overflows: true, left: true, right: false }); // at the end
    expect(scrollEdges(179.5, 480, 300)).toEqual({ overflows: true, left: true, right: false }); // a zoomed screen's rounding
  });

  it('while it scrolls it is a keyboard stop with a name that says so (a group, not a landmark per day)', () => {
    expect(regionProps(scrollEdges(0, 480, 300), 'Income, expenses and costs chart')).toEqual({
      tabIndex: 0,
      role: 'group',
      'aria-label': 'Income, expenses and costs chart, scrolls sideways',
    });
  });

  it('it stays a keyboard stop while it has the focus, also if it stops scrolling then (code review)', () => {
    expect(regionProps(NO_EDGES, 'Recent activity', true)).toEqual({ tabIndex: 0, role: 'group', 'aria-label': 'Recent activity, scrolls sideways' });
    expect(regionProps(NO_EDGES, 'Recent activity', false)).toEqual({});
  });

  it('the newest month is placed the first time the box really overflows, not while it fits (a phone turned to portrait, code review)', () => {
    expect(shouldPlaceAtEnd(true, false, NO_EDGES)).toBe(false); // landscape: it fits, nothing placed yet
    expect(shouldPlaceAtEnd(true, false, scrollEdges(0, 480, 300))).toBe(true); // portrait: now it scrolls
    expect(shouldPlaceAtEnd(true, true, scrollEdges(0, 480, 300))).toBe(false); // once only: the user's own scrolling is kept
    expect(shouldPlaceAtEnd(false, false, scrollEdges(0, 480, 300))).toBe(false); // the table and the lists start at the left
  });

  it('the newest month in view: scrolled to the far end, or not at all when it fits', () => {
    expect(endScrollLeft(480, 300)).toBe(180);
    expect(endScrollLeft(300, 300)).toBe(0);
    expect(endScrollLeft(250, 300)).toBe(0);
    expect(sameEdges(scrollEdges(0, 480, 300), { overflows: true, left: false, right: true })).toBe(true);
    expect(sameEdges(NO_EDGES, scrollEdges(0, 480, 300))).toBe(false);
  });
});

describe('what the user sees: the six-month chart (Home, and Charts in Transactions)', () => {
  const html = renderToStaticMarkup(createElement(FlowColumns, { months }));

  it('the legend stays outside; the chart and the table each sit in their own scrolling box', () => {
    const boxes = [...html.matchAll(/<div class="scroll-x-wrap"><div class="scroll-x">/g)];
    expect(boxes).toHaveLength(2);
    expect(html.indexOf('class="flow-legend small"')).toBeLessThan(boxes[0]!.index!);
    expect(html).toMatch(/<div class="scroll-x-wrap"><div class="scroll-x"><svg class="flow-chart"[\s\S]*?<\/svg><\/div><\/div><div class="scroll-x-wrap"><div class="scroll-x"><table class="flow-table small">/);
    // Every figure is still there, in full.
    expect(html).toContain('₱1,250,000.05');
    expect(html).toContain('<th scope="row">December 2026</th>');
  });

  it('before it is measured (or when it fits) a box is plain: no Tab stop, no fade', () => {
    expect(html).not.toMatch(/scroll-x"[^>]*tabindex/);
    expect(html).not.toContain('data-more-');
  });

  it('the chart starts at the newest month; the table starts at its Month column', () => {
    const charts = code('src/charts.tsx');
    expect(charts).toContain('<ScrollX label="Income, expenses and costs chart" startAtEnd>');
    expect(charts).toContain('<ScrollX label="Income, expenses and costs table">');
    // The months run oldest to newest, left to right: the far end is the newest.
    expect([...html.matchAll(/class="flow-axis">([^<]+)</g)].map((m) => m[1])).toEqual(['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
  });
});

describe('the scrolling box itself', () => {
  it('draws its children inside, hidden with a folded day, with room for a list\x27s shadow', () => {
    const html = renderToStaticMarkup(createElement(ScrollX, { label: 'Today entries', room: true, hidden: true, children: createElement('ul', { className: 'rows' }) }));
    expect(html).toBe('<div class="scroll-x-wrap room" hidden=""><div class="scroll-x"><ul class="rows"></ul></div></div>');
  });

  it('measures on first draw, on resize, on a swapped child and on scroll; scrolls only while it overflows; the far end once', () => {
    const ui = code('src/ui.tsx');
    const box = /export function ScrollX\([\s\S]*?\n\}\n/.exec(ui)![0];
    expect(box).toMatch(/<div ref=\{box\} className="scroll-x" \{\.\.\.regionProps\(edges, label, focused\)\}/);
    // Focus of the box itself, not of a row inside it.
    expect(box).toContain('onFocus={(e) => e.target === e.currentTarget && setFocused(true)} onBlur={(e) => e.target === e.currentTarget && setFocused(false)}');
    expect(box).toContain("data-scrolls={edges.overflows ? '' : undefined}");
    expect(box).toContain("data-more-left={edges.left ? '' : undefined}");
    expect(box).toContain("data-more-right={edges.right ? '' : undefined}");
    expect(box).toContain('const next = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth);');
    expect(box).toMatch(/if \(!el \|\| !shouldPlaceAtEnd\(startAtEnd, placed\.current, edges\)\) return;\s*el\.scrollLeft = endScrollLeft\(el\.scrollWidth, el\.clientWidth\);\s*placed\.current = true;\s*\}, \[startAtEnd, edges\]\);/);
    expect(box).toContain('new ResizeObserver(measure)');
    expect(box).toContain('for (const child of Array.from(el.children)) sizes?.observe(child);');
    expect(box).toContain('swaps?.observe(el, { childList: true });');
    expect(box).toContain("el.addEventListener('scroll', measure, { passive: true });");
    expect(box).toMatch(/return \(\) => \{\s*sizes\?\.disconnect\(\);\s*swaps\?\.disconnect\(\);\s*el\.removeEventListener\('scroll', measure\);/);
  });
});

describe('the places that scroll', () => {
  it('Home: Recent activity, with the chart card', () => {
    const home = code('src/screens/Home.tsx');
    expect(home).toMatch(/<ScrollX label="Recent activity" room>\s*<ul className="rows">/);
    expect(home).toContain('{perMonth.value ? <FlowColumns months={perMonth.value} /> : null}');
  });

  it('History (the tab and All transactions share DayList): only the rows scroll, the day header stays outside', () => {
    const t = code('src/screens/Transactions.tsx');
    expect(t).toMatch(/<\/h3>\s*(\{\}\s*)?<ScrollX label=\{`\$\{g\.label\} entries`\} room hidden=\{!open\}>\s*<ul id=\{listId\} className="rows" hidden=\{!open\}>/);
    expect(t).toContain('<DayList h={h} shown={latest} onEdit={setEditing} />');
    expect(t).toContain('<DayList h={h} shown={paged.rows} onEdit={setEditing} />');
    // Folding still works: the header's button still controls the list.
    expect(t).toContain('aria-expanded={open} aria-controls={listId}');
  });
});

describe('the styles: only these boxes scroll sideways, the page never does', () => {
  it('overflow-x is set on the scrolling box (and the tab bar it already had), nowhere else', () => {
    const scrollers = rules.filter(([, body]) => /overflow(-x)?:\s*(auto|scroll)/.test(body)).map(([sel]) => sel);
    expect(scrollers.sort()).toEqual(['.scroll-x-wrap[data-scrolls] > .scroll-x', 'nav.tabs']);
    // Only while the content overflows: a box that fits is a plain box.
    expect(rule('.scroll-x-wrap[data-scrolls] > .scroll-x')).toMatch(/overflow-x: auto;/);
  });

  it('nothing on html or body (no clipping that would hide the page\x27s own scrolling)', () => {
    for (const [sel, body] of rules.filter(([s]) => /^(html|body)$/.test(s))) expect(body, sel).not.toMatch(/overflow/);
  });

  it('the grid cards can shrink below their content, so the box (not the page) scrolls', () => {
    expect(rule('.chart-card')).toMatch(/min-width: 0;/);
    expect(rule('.dash')).toMatch(/grid-template-columns: 1fr;/);
  });

  it('the soft edge never covers a click: pointer-events none, drawn only while there is more that way', () => {
    const fade = rule('.scroll-x-wrap::before,\n.scroll-x-wrap::after');
    expect(fade).toMatch(/pointer-events: none;/);
    expect(fade).toMatch(/position: absolute;/);
    expect(fade).toMatch(/opacity: 0;/);
    expect(fade).not.toMatch(/z-index/);
    expect(rule('.scroll-x-wrap')).toMatch(/position: relative;/); // the fades stay inside the box, under the day header
    expect(rule('.scroll-x-wrap[data-more-left]::before,\n.scroll-x-wrap[data-more-right]::after')).toMatch(/opacity: 1;/);
    expect(rule('.scroll-x-wrap::before')).toMatch(/linear-gradient\(to right, var\(--panel\), transparent\)/);
    expect(rule('.scroll-x-wrap::after')).toMatch(/linear-gradient\(to left, var\(--panel\), transparent\)/);
  });

  it('a visible focus ring while it is a keyboard stop', () => {
    expect(rule('.scroll-x:focus-visible')).toMatch(/outline: 3px solid var\(--focus\);\s*outline-offset: -3px;/);
  });

  it('readable widths instead of squashing; figures on one line; the Month column stays', () => {
    expect(rule('.scroll-x > .flow-chart')).toMatch(/min-width: 300px;/);
    expect(rule('.scroll-x > ul.rows')).toMatch(/min-width: 20rem;/);
    expect(rules.some(([sel, body]) => sel === 'table.flow-table th,\ntable.flow-table td' && /white-space: nowrap;/.test(body))).toBe(true);
    expect(rule(".scroll-x table.flow-table th[scope='row'],\n.scroll-x table.flow-table thead th:first-child")).toMatch(/position: sticky;\s*left: 0;\s*background: var\(--panel\);/);
  });

  it('the box never reaches past its own content, so it never sits over the day header or a button (code review)', () => {
    for (const [sel, body] of rules.filter(([sel]) => sel.includes('scroll-x'))) expect(body, sel).not.toMatch(/margin[^:]*:\s*-/);
    // Room only under a list while it scrolls; a folded day's box is gone.
    expect(rule('.scroll-x-wrap.room[data-scrolls] > .scroll-x')).toMatch(/padding-bottom: 0\.5rem;/);
    expect(rule('.scroll-x-wrap.room::before,\n.scroll-x-wrap.room::after')).toMatch(/bottom: 0\.5rem;/);
    expect(rule('.scroll-x-wrap[hidden]')).toMatch(/display: none;/);
  });

  it('the table: the same look with separate borders, row lines kept by the sticky Month cells, an edge while there is more on the left', () => {
    expect(rule('table.flow-table')).toMatch(/border-collapse: separate;\s*border-spacing: 0;/);
    expect(rule(".scroll-x-wrap[data-more-left] table.flow-table th[scope='row'],\n.scroll-x-wrap[data-more-left] table.flow-table thead th:first-child")).toMatch(
      /box-shadow: inset -1px 0 0 var\(--line-strong\);/,
    );
  });
});
