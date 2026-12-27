// "Where your money is" on the web (2026-12-26): every legend item is a
// switch, a part switched off leaves the donut and the centre is worked out
// again. The donut is drawn to HTML here (react-dom/server, no browser) so the
// test sees what the user sees: which slices are drawn, the buttons and their
// state, the centre lines, Show all. The styles and Home's source are checked
// for the rest (nothing covers the legend; the real figures stay). The hero
// is drawn too: its Have and Net worth follow the switches (approved 14:18).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HiddenParts, donutView, formatMoney, heroFigures, type Part } from '@nami/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ToggleDonut } from '../src/charts';
import { hiddenParts } from '../src/lib/donutMemory';
import { HomeHero } from '../src/screens/HomeHero';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const css = code('src/styles.css');
const home = code('src/screens/Home.tsx');
const heroCode = code('src/screens/HomeHero.tsx');

const parts: Part[] = [
  { key: 'stashed', label: 'In stashes', minor: 50_000 },
  { key: 'wallet:cash', label: 'Cash', minor: 30_000 },
  { key: 'wallet:bank', label: 'Bank', minor: 10_000 },
  { key: 'lent', label: 'Lent out (owed to you)', minor: 10_000 },
];

const draw = (hidden: string[], debts = 0) =>
  renderToStaticMarkup(createElement(ToggleDonut, { view: donutView(parts, new Set(hidden), debts), label: 'Where your money is', onToggle: vi.fn(), onShowAll: vi.fn() }));
const slices = (html: string) => (html.match(/<path [^>]*class="donut-slice switchable"/g) ?? []).length;
const buttons = (html: string) => [...html.matchAll(/<button type="button" class="legend-toggle" aria-pressed="(true|false)">([\s\S]*?)<\/button>/g)];
const centre = (html: string) => /<div class="donut-center">([\s\S]*?)<\/div>/.exec(html)![1]!;
const status = (html: string) => /<p class="visually-hidden" role="status">([\s\S]*?)<\/p>/.exec(html)![1]!;
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

describe('what the user sees: nothing switched off', () => {
  it('four slices, four pressed buttons, "You have" and the total, no Show all', () => {
    const html = draw([]);
    expect(slices(html)).toBe(4);
    const b = buttons(html);
    expect(b.map((m) => m[1])).toEqual(['true', 'true', 'true', 'true']);
    expect(text(centre(html))).toBe(`You have${formatMoney(100_000)}`);
    expect(html).not.toContain('Show all');
    expect(html).not.toContain('(hidden)');
    // Nothing is said until the user switches something.
    expect(status(html)).toBe('');
  });
});

describe('what the user sees: one part switched off', () => {
  it('its slice is gone, its button is not pressed and says "(hidden)", the centre recomputes, Show all appears', () => {
    const html = draw(['lent']);
    expect(slices(html)).toBe(3);
    expect(html).not.toMatch(/<title>Lent out/);
    const b = buttons(html);
    expect(b.map((m) => m[1])).toEqual(['true', 'true', 'true', 'false']);
    expect(text(b[3]![2]!)).toBe(`Lent out (owed to you) (hidden)${formatMoney(10_000)}`);
    expect(b[3]![2]).toContain('<span class="visually-hidden"> (hidden)</span>');
    // The hollow swatch: colour is never the only sign, but it still says which colour it was.
    expect(b[3]![2]).toContain('background:transparent;box-shadow:inset 0 0 0 2px var(--chart-4)');
    // The middle has room for little: the short name (garp N2); the legend keeps the full one.
    expect(text(centre(html))).toBe(`Without Lent out${formatMoney(90_000)}of ${formatMoney(100_000)}`);
    expect(html).toContain('<button type="button" class="link show-all">Show all</button>');
    // The centre is plain text, so a screen reader reading the page finds it too.
    expect(html).not.toMatch(/donut-center"[^>]*aria-hidden/);
    // Drawn without a switch (a reload, coming back to Home): nothing is announced.
    expect(status(html)).toBe('');
    // Shares are of the shown total; the chart's spoken summary leaves the hidden part out.
    expect(text(b[0]![2]!)).toContain('56%');
    expect(html).toMatch(/aria-label="Where your money is, Without Lent out: In stashes ₱500\.00 \(56%\), Cash ₱300\.00 \(33%\), Bank ₱100\.00 \(11%\)"/);
  });

  it('the other slices keep their colours', () => {
    const all = draw([]).match(/fill="var\(--chart-\d\)"/g);
    const some = draw(['stashed']).match(/fill="var\(--chart-\d\)"/g);
    expect(some).toEqual(all!.slice(1));
  });
});

describe('what the user sees: several parts, then everything', () => {
  it('"Without 2 parts"', () => {
    const html = draw(['lent', 'stashed']);
    expect(slices(html)).toBe(2);
    expect(text(centre(html))).toBe(`Without 2 parts${formatMoney(40_000)}of ${formatMoney(100_000)}`);
  });

  it('"Everything is hidden": an empty ring, no slice, every button not pressed, Show all', () => {
    const html = draw(['lent', 'stashed', 'wallet:cash', 'wallet:bank']);
    expect(slices(html)).toBe(0);
    expect(html).toMatch(/<circle [^>]*stroke="var\(--line\)"/);
    expect(text(centre(html))).toBe('Everything is hidden');
    expect(buttons(html).map((m) => m[1])).toEqual(['false', 'false', 'false', 'false']);
    expect(html).toContain('Show all');
  });
});

describe('the switches are real buttons', () => {
  it('clicking a legend button or a slice switches that part; Show all clears and keeps the keyboard in the legend', () => {
    const charts = code('src/charts.tsx');
    expect(charts).toContain('aria-pressed={!item.hidden} onClick={() => setSaid(onToggle(item.key).spoken)}');
    expect(charts).toContain('className="donut-slice switchable" onClick={() => setSaid(onToggle(item.key).spoken)}');
    expect(charts).toMatch(/setSaid\(onShowAll\(\)\.spoken\);\s*firstToggle\.current\?\.focus\(\);/);
  });

  it('screen readers hear the new centre after a switch only, never on a reload (code review)', () => {
    const charts = code('src/charts.tsx');
    // The status line holds what a switch led to ...
    expect(charts).toContain("const [said, setSaid] = useState('');");
    expect(charts).toMatch(/<p className="visually-hidden" role="status">\s*\{statusLine\(said, view\.spoken\)\}\s*<\/p>/);
    // ... and empties itself (removals are not read out) once the shown centre is different, e.g. after a reload with new amounts (garp N3: statusLine is tested in the shared tests).
    expect(charts).toMatch(/useEffect\(\(\) => \{\s*if \(said && !statusLine\(said, view\.spoken\)\) setSaid\(''\);\s*\}, \[said, view\.spoken\]\);/);
    // The handlers hand back the new view, whose centre is what gets said.
    const v = donutView(parts, new Set(['lent']));
    // Said: the full name, and the new net worth, kept short.
    expect(v.spoken).toBe(`Without Lent out (owed to you): ${formatMoney(90_000)} of ${formatMoney(100_000)}. Net worth ${formatMoney(90_000)}.`);
  });

  it('Home switches per signed-in user, in memory (no storage, nothing saved anywhere)', () => {
    expect(home).toContain('const hidden = useSyncExternalStore(hiddenParts.subscribe, () => hiddenParts.forUser(user.id));');
    expect(home).toContain('const view = data.data && a ? donutView(a.parts, hidden, a.debts_minor) : null;');
    expect(home).toContain('view={view}');
    expect(home).toContain('onToggle={(key) => donutView(a.parts, hiddenParts.toggle(user.id, key), a.debts_minor)}');
    expect(home).toContain('onShowAll={() => donutView(a.parts, hiddenParts.showAll(user.id), a.debts_minor)}');
    expect(hiddenParts).toBeInstanceOf(HiddenParts);
    const memory = code('src/lib/donutMemory.ts');
    expect(memory).not.toMatch(/sessionStorage|localStorage|api\./);
  });

  it('a switch for a part that left the legend is forgotten once the data is loaded (code review)', () => {
    expect(home).toContain("const legendKeys = view ? view.items.map((i) => i.key).join(' ') : null;");
    expect(home).toContain('const mayForget = canForgetSwitches({ loaded: view !== null });');
    expect(home).toMatch(/useEffect\(\(\) => \{\s*if \(mayForget && legendKeys !== null\) hiddenParts\.keepOnly\(user\.id, legendKeys\.split\(' '\)\);\s*\}, \[user\.id, legendKeys, mayForget\]\);/);
    // While Home loads (no data yet) nothing is forgotten.
    expect(home).toMatch(/const view = data\.data && a \?/);
  });
});

describe('what the user sees in the hero: Have and Net worth follow the switches (approved 14:18)', () => {
  const real = { net_minor: 70_000, assets_minor: 100_000, debts_minor: 30_000 };
  const flow = { income_minor: 500_000, expense_minor: 120_000, cost_minor: 30_000 };
  const drawHero = (hidden: string[], a = real) =>
    renderToStaticMarkup(createElement(HomeHero, { hero: heroFigures(a, donutView(parts, new Set(hidden), a.debts_minor)), monthName: 'December 2026', flow, onShowAll: vi.fn() }));
  const label = (html: string) => /<span class="hero-label" id="[^"]+">([\s\S]*?)<\/span>/.exec(html)![1]!;
  /** The group is named by the visible label (garp R3), not by a copy of its words. */
  const namedByLabel = (html: string) => {
    const group = /^<div class="[^"]*" tabindex="-1" role="group" aria-labelledby="([^"]+)">/.exec(html);
    expect(group).not.toBeNull();
    expect(html).toContain(`<span class="hero-label" id="${group![1]}">`);
    expect(html).not.toMatch(/^<div[^>]*aria-label=/);
    return group![1]!;
  };
  const big = (html: string) => /<span class="(money[^"]*big)">([\s\S]*?)<\/span>/.exec(html)!;
  const row = (html: string) => text(/<div class="hero-row">([\s\S]*?)<\/div>/.exec(html)![1]!);
  const monthLine = 'December 2026: in ₱5,000.00out ₱1,200.00costs ₱300.00';

  it('nothing off: exactly as before (the same markup the hero had, plus only what screen readers use)', () => {
    const html = drawHero([]);
    const id = namedByLabel(html);
    const asBefore = html
      .replace(` tabindex="-1" role="group" aria-labelledby="${id}"`, '')
      .replace(` class="hero-label" id="${id}"`, '')
      .replace('<p class="visually-hidden" role="status"></p>', '');
    expect(asBefore).toBe(
      '<div class="hero span-2"><span>Net worth (what you have minus what you owe)</span><span class="money  big">₱700.00</span>' +
        '<div class="hero-row"><span>Have <strong>₱1,000.00</strong></span><span>Owe <strong>₱300.00</strong></span>' +
        '<span>December 2026: in <strong>₱5,000.00</strong></span><span>out <strong>₱1,200.00</strong></span><span>costs <strong>₱300.00</strong></span></div></div>',
    );
    expect(html).not.toContain('Show all');
  });

  it('one part off: Have = the shown total, Net worth = shown - owe, Owe real; marked with the short name; Show all', () => {
    const html = drawHero(['lent']);
    expect(html).toMatch(/^<div class="hero span-2 filtered" tabindex="-1" role="group" aria-labelledby="[^"]+">/);
    namedByLabel(html);
    expect(label(html)).toBe('Net worth · without Lent out');
    expect(big(html)[2]).toBe('₱600.00');
    expect(row(html)).toBe(`Have ₱900.00Owe ₱300.00${monthLine}`);
    expect(html).toContain('<button type="button" class="link hero-show-all">Show all</button>');
    // Drawn without a Show all (a reload): nothing is announced.
    expect(html).toContain('<p class="visually-hidden" role="status"></p>');
  });

  it('several parts off, then everything: "· without N parts"; Have 0 and Net worth minus what you owe', () => {
    const two = drawHero(['lent', 'stashed']);
    expect(label(two)).toBe('Net worth · without 2 parts');
    expect(big(two)[2]).toBe('₱100.00');
    expect(row(two)).toBe(`Have ₱400.00Owe ₱300.00${monthLine}`);
    const all = drawHero(['lent', 'stashed', 'wallet:cash', 'wallet:bank']);
    expect(label(all)).toBe('Net worth · without 4 parts');
    expect(big(all)[2]).toBe('-₱300.00');
    expect(row(all)).toBe(`Have ₱0.00Owe ₱300.00${monthLine}`);
  });

  it('below 0: the minus sign and the negative style, not colour alone', () => {
    const html = drawHero(['stashed', 'wallet:cash'], { net_minor: 40_000, assets_minor: 100_000, debts_minor: 60_000 });
    expect(big(html)[1]).toBe('money neg big');
    expect(big(html)[2]).toBe('-₱400.00');
    // The hero keeps its own text colour (contrast on the accent), so the minus sign is the sign.
    expect(css).toMatch(/\.hero \.money\.neg \{\s*color: inherit;\s*\}/);
  });

  it('exact centavos in what is shown', () => {
    const tiny = [
      { key: 'a', label: 'A', minor: 10 },
      { key: 'b', label: 'B', minor: 20 },
      { key: 'c', label: 'C', minor: 7 },
    ];
    const html = renderToStaticMarkup(
      createElement(HomeHero, { hero: heroFigures({ net_minor: 30, assets_minor: 37, debts_minor: 7 }, donutView(tiny, new Set(['c']), 7)), monthName: 'December 2026', flow: null, onShowAll: vi.fn() }),
    );
    expect(big(html)[2]).toBe('₱0.23');
    expect(row(html)).toBe('Have ₱0.30Owe ₱0.07');
  });

  it('Show all in the hero uses the same memory as the card, so both come back together', () => {
    // Home: the hero's Show all clears hiddenParts for this user, the memory the donut reads.
    expect(home).toContain('onShowAll={() => heroFigures(a, donutView(a.parts, hiddenParts.showAll(user.id), a.debts_minor))}');
    expect(home).toContain('const hidden = useSyncExternalStore(hiddenParts.subscribe, () => hiddenParts.forUser(user.id));');
    expect(home).toContain('const hero = a ? heroFigures(a, view) : null;');
    // The button calls it, says the hero's new figures and keeps the keyboard on the hero.
    expect(heroCode).toMatch(/className="link hero-show-all"\s*onClick=\{\(\) => \{\s*setSaid\(onShowAll\(\)\.spoken\);\s*box\.current\?\.focus\(\);/);
    expect(heroCode).toMatch(/<p className="visually-hidden" role="status">\s*\{statusLine\(said, hero\.spoken\)\}\s*<\/p>/);
    // One memory: Show all tells every screen, and the card then draws every part.
    const told = vi.fn();
    const stop = hiddenParts.subscribe(told);
    hiddenParts.toggle('hero-test', 'lent');
    expect(heroFigures(real, donutView(parts, hiddenParts.forUser('hero-test'), 30_000)).filtered).toBe(true);
    hiddenParts.showAll('hero-test');
    expect(told).toHaveBeenCalledTimes(2);
    expect(donutView(parts, hiddenParts.forUser('hero-test'), 30_000).hiddenCount).toBe(0);
    expect(heroFigures(real, donutView(parts, hiddenParts.forUser('hero-test'), 30_000)).filtered).toBe(false);
    stop();
  });

  it('the 14:09 sum and hero line are gone', () => {
    expect(draw(['lent'], 30_000)).not.toContain('net-sum');
    expect(code('src/charts.tsx')).not.toMatch(/net-sum|netNote|netLine/);
    expect(home).not.toMatch(/hero-without|netLine/);
    expect(css).not.toMatch(/net-sum|hero-without/);
  });
});

describe('the real figures stay', () => {
  it('Owe, the line under What you owe and this month\x27s figures read the Allocation and the month, not the donut', () => {
    expect(home).toContain('Free in wallets {peso(a.available_minor)} · In stashes {peso(a.stashed_minor)} · Lent out {peso(a.lent_minor)}');
    expect(home).toContain('flow={flowNow.value}');
    expect(heroCode).toContain('Owe <strong>{peso(hero.owe_minor)}</strong>');
    expect(heroCode).toMatch(/\{monthName\}: in <strong>\{peso\(flow\.income_minor\)\}<\/strong>/);
    // The donut's figures reach the hero only through heroFigures.
    expect((home.match(/donutView\(/g) ?? []).length).toBe(4); // the view, the new view after a switch or the card's Show all, and the hero's Show all
    expect(home).not.toMatch(/shown_minor|full_minor|net_shown_minor/);
  });
});

describe('the styles: nothing covers the legend, hidden is not colour only, focus shows', () => {
  it('the centre overlay stays inside the donut and lets clicks through', () => {
    expect(css).toMatch(/\.donut \{\s*position: relative;/);
    expect(css).toMatch(/\.donut-center \{\s*position: absolute;\s*inset: 0;[\s\S]*?pointer-events: none;\s*\}/);
    // The legend sits beside the donut, never under an overlay or raised above it.
    const legend = /\.legend-box \{([\s\S]*?)\}/.exec(css)![1]!;
    expect(legend).not.toMatch(/position|z-index|margin-top: -/);
    expect(/button\.legend-toggle \{([\s\S]*?)\}/.exec(css)![1]).not.toMatch(/position|z-index|pointer-events/);
  });

  it('a switched-off part is struck through and greyed', () => {
    expect(css).toMatch(
      /button\.legend-toggle\[aria-pressed='false'\] \.legend-label,\s*button\.legend-toggle\[aria-pressed='false'\] \.money \{\s*color: var\(--muted\);\s*text-decoration: line-through;\s*\}/,
    );
  });

  it('the buttons are at least 44px tall, with the focus ring all buttons have', () => {
    expect(/button\.legend-toggle \{([\s\S]*?)\}/.exec(css)![1]).toContain('min-height: 44px;');
    expect(/button\.link\.show-all \{([\s\S]*?)\}/.exec(css)![1]).toContain('min-height: 44px;');
    // Two classes beat the plain button.link rule (min-height: 0) that comes later.
    expect(css.indexOf('button.link.show-all {')).toBeLessThan(css.indexOf('button.link {'));
    // The hero's Show all: 44px, readable on the hero's colour, with a ring in that colour.
    expect(/\.hero button\.link\.hero-show-all \{([\s\S]*?)\}/.exec(css)![1]).toMatch(/min-height: 44px;[\s\S]*color: var\(--on-accent\);/);
    expect(css).toMatch(/\.hero button\.link\.hero-show-all:focus-visible \{\s*outline: 3px solid var\(--on-accent\);/);
    // The hero itself (where the keyboard lands after Show all): the ring inside, on the accent, not on the page around it.
    expect(css).toMatch(/\.hero:focus-visible \{\s*outline: 3px solid var\(--on-accent\);\s*outline-offset: -6px;\s*\}/);
    expect(css).toMatch(/button:focus-visible,\s*a:focus-visible \{\s*outline: 3px solid var\(--focus\);/);
    expect(css).not.toMatch(/legend-toggle[^{]*\{[^}]*outline: (none|0)/);
  });

  it('the screen-reader text is hidden from sight only', () => {
    expect(css).toMatch(/\.visually-hidden \{\s*position: absolute;\s*width: 1px;\s*height: 1px;[\s\S]*?clip: rect\(0 0 0 0\);/);
  });
});
