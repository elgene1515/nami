// "Where your money is" on the phone (2026-12-26): every legend row is a
// switch (44 points or more), a part switched off leaves the donut, the centre
// is worked out again and said to screen readers, Show all brings every part
// back, and the top card's Have and Net worth follow (approved 14:18). No phone
// here: the shared helpers are run (packages/shared/test/donut.test.ts covers
// the sums) and the screens' source is checked for what the user sees.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HiddenParts, donutView, heroFigures } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { hiddenParts } from '../src/state/donutMemory';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const home = code('src/screens/Home.tsx');
const charts = code('src/ui/charts.tsx');
const donut = /export function ToggleDonut\([\s\S]*?\n\}\n/.exec(charts)![0];

describe('the donut draws only the parts still shown', () => {
  it('slices come from the view\x27s values (0 for a part switched off: no slice), colours by each item\x27s fixed slot', () => {
    expect(donut).toContain('const arcs = donutArcs(view.values, DONUT.size, DONUT.ring, DONUT.gap);');
    expect(donut).toContain('return d ? <Path key={item.key} d={d} fill={colour(item.slot)} fillRule="evenodd" onPress={() => toggle(item.key)} /> : null;');
    // Everything switched off: the empty grey ring.
    expect(donut).toMatch(/\{shown\.length === 0 \? \(\s*<Circle /);
  });

  it('the centre: the top line (two lines at most inside the hole), the amount and "of <full total>" when there are', () => {
    expect(donut).toMatch(/maxWidth: 104, textAlign: 'center' \}\} numberOfLines=\{2\}>\s*\{view\.centerTop\}/);
    expect(donut).toContain('{view.centerValue ? <Text');
    expect(donut).toContain('{view.centerBottom ? <Text');
    // The overlay never takes a tap meant for a slice or the legend.
    expect(donut).toMatch(/StyleSheet\.absoluteFill, \{ alignItems: 'center', justifyContent: 'center' \}\]\} pointerEvents="none"/);
  });
});

describe('every legend row is a switch', () => {
  it('a switch with its state, a spoken label with "(hidden)" and a hint', () => {
    expect(donut).toContain('onPress={() => toggle(item.key)}\n            accessibilityRole="switch"\n            accessibilityState={{ checked: !item.hidden }}');
    expect(donut).toContain("accessibilityLabel={`${item.label}, ${peso(item.minor)}${item.hidden ? ' (hidden)' : `, ${item.share}`}`}");
    expect(donut).toContain("accessibilityHint={item.hidden ? 'Shows it in the chart again.' : 'Leaves it out of the chart.'}");
  });

  it('at least 44 points tall', () => {
    expect(donut).toContain('style={({ pressed }) => [s.toggleRow, { opacity: pressed ? 0.6 : 1 }]}');
    expect(charts).toMatch(/toggleRow: \{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44,/);
  });

  it('switched off is not colour only: struck through, greyed, a hollow swatch', () => {
    expect((donut.match(/textDecorationLine: item\.hidden \? 'line-through' : 'none'/g) ?? []).length).toBe(2);
    expect(donut).toContain('color: item.hidden ? c.muted : c.text');
    expect(donut).toContain('item.hidden ? { borderWidth: 2, borderColor: colour(item.slot) } : { backgroundColor: colour(item.slot) }');
  });

  it('Show all appears only when something is off', () => {
    expect(donut).toContain('{view.hiddenCount ? <Button title="Show all" kind="ghost" onPress={showAll} /> : null}');
  });

  it('after Show all the screen reader moves to the first row, as the button goes away (code review)', () => {
    expect(donut).toContain('const firstRow = useRef<ComponentRef<typeof View>>(null);');
    expect(donut).toContain('ref={i === 0 ? firstRow : undefined}');
    // Focus first, then the new centre, queued (code review: the other way round the focus read-out can swallow it).
    expect(donut).toMatch(/const showAll = \(\) => \{\s*const next = onShowAll\(\);\s*if \(firstRow\.current\) AccessibilityInfo\.sendAccessibilityEvent\(firstRow\.current, 'focus'\);\s*say\(next\);\s*\};/);
  });

  it('the chart\x27s spoken summary starts with the recomputed centre', () => {
    expect(donut).toContain('const summary = view.allHidden ? `${label}: ${view.spoken}` : `${label}: ${view.spoken} ${parts}`;');
  });
});

describe('the top card follows the switches (approved 14:18)', () => {
  const card = /<View style=\{\{ backgroundColor: c\.accent[\s\S]*?\n {10}<\/View>/.exec(home)![0];

  it('its label, Net worth and Have come from heroFigures; Owe stays real', () => {
    expect(home).toContain("const hero = data === 'too large' ? null : heroFigures(data.alloc, view);");
    expect(card).toContain("<Text style={{ color: c.onAccent, fontSize: 14, ...(hero.filtered ? { fontWeight: '700' as const } : null) }}>{hero.label}</Text>");
    expect(card).toMatch(/<Text ref=\{heroNet\} style=\{\{ color: c\.onAccent, fontSize: 30, fontWeight: '700', fontVariant: \['tabular-nums'\] \}\}>\s*\{peso\(hero\.net_minor\)\}\s*<\/Text>/);
    expect(card).toContain('{`Have ${peso(hero.have_minor)} · Owe ${peso(hero.owe_minor)}`}');
    // What it shows, from the same helper (the sums are tested in the shared tests).
    const a = { net_minor: 70_000, assets_minor: 100_000, debts_minor: 30_000 };
    const parts = [
      { key: 'stashed', label: 'In stashes', minor: 50_000 },
      { key: 'wallet:cash', label: 'Cash', minor: 30_000 },
      { key: 'wallet:bank', label: 'Bank', minor: 10_000 },
      { key: 'lent', label: 'Lent out (owed to you)', minor: 10_000 },
    ];
    expect(heroFigures(a, donutView(parts, new Set(['lent']), 30_000))).toMatchObject({ label: 'Net worth · without Lent out', net_minor: 60_000, have_minor: 90_000, owe_minor: 30_000 });
    expect(heroFigures(a, donutView(parts, new Set(['lent', 'stashed', 'wallet:cash', 'wallet:bank']), 30_000))).toMatchObject({ label: 'Net worth · without 4 parts', net_minor: -30_000, have_minor: 0 });
  });

  it('with nothing off it is exactly as before: the same label and style, the real figures, no Show all', () => {
    const a = { net_minor: 70_000, assets_minor: 100_000, debts_minor: 30_000 };
    expect(heroFigures(a, donutView([{ key: 'wallet:cash', label: 'Cash', minor: 100_000 }], new Set(), 30_000))).toEqual({
      label: 'Net worth (what you have minus what you owe)',
      net_minor: 70_000,
      have_minor: 100_000,
      owe_minor: 30_000,
      filtered: false,
      spoken: 'Net worth ₱700.00. Have ₱1,000.00, owe ₱300.00.',
    });
    expect(card).toMatch(/\{hero\.filtered \? \(\s*<Pressable/);
  });

  it('Show all in the card: the same memory as the donut\x27s, said, the reader moves to the net worth, 44 points', () => {
    const show = /<Pressable[\s\S]*?<\/Pressable>/.exec(card)![0];
    expect(show).toContain('heroFigures(data.alloc, donutView(data.alloc.parts, hiddenParts.showAll(userId), data.alloc.debts_minor))');
    // Focus first, then the real figures, queued (code review).
    expect(show).toMatch(/if \(heroNet\.current\) AccessibilityInfo\.sendAccessibilityEvent\(heroNet\.current, 'focus'\);\s*AccessibilityInfo\.announceForAccessibilityWithOptions\(next\.spoken, \{ queue: true \}\);/);
    expect(show).toContain('accessibilityRole="button"');
    expect(show).toContain('minHeight: 44');
    expect(show).toContain('>Show all</Text>');
    expect(home).toContain('const heroNet = useRef<ComponentRef<typeof Text>>(null);');
  });

  it('this month\x27s figures, the sync line and the line under What you owe stay real', () => {
    expect(card).toContain('{`${monthLabel(month, true)}: in ${peso(data.now.income_minor)} · out ${peso(data.now.expense_minor)} · costs ${peso(data.now.cost_minor)}`}');
    expect(card).toContain('{syncLine(app.status)}');
    expect(home).toContain('{`Free in wallets ${peso(data.alloc.available_minor)} · In stashes ${peso(data.alloc.stashed_minor)} · Lent out ${peso(data.alloc.lent_minor)}`}');
  });

  it('the 14:09 sum and top-card line are gone', () => {
    expect(charts).not.toMatch(/netSum|netRow|netNote|net_shown_minor/);
    expect(home).not.toMatch(/netLine|net_shown_minor/);
  });
});

describe('Home: per user, in memory, view only', () => {
  it('the switches are kept per signed-in user while the app runs (in memory)', () => {
    expect(home).toContain('const { userId } = usePhone();');
    expect(home).toContain('const hidden = useSyncExternalStore(hiddenParts.subscribe, () => hiddenParts.forUser(userId));');
    expect(home).toContain("const view = data === 'too large' ? null : donutView(data.alloc.parts, hidden, data.alloc.debts_minor);");
    expect(home).toContain('view={view}');
    expect(hiddenParts).toBeInstanceOf(HiddenParts);
    expect(code('src/state/donutMemory.ts')).not.toMatch(/AsyncStorage|SecureStore|sqlite|db\./i);
  });

  it('after a switch, screen readers hear the new centre, queued behind the switch\x27s own on/off on iOS (code review)', () => {
    expect(home).toContain('onToggle={(key) => donutView(data.alloc.parts, hiddenParts.toggle(userId, key), data.alloc.debts_minor)}');
    expect(home).toContain('onShowAll={() => donutView(data.alloc.parts, hiddenParts.showAll(userId), data.alloc.debts_minor)}');
    expect(donut).toContain('const say = (next: DonutView) => AccessibilityInfo.announceForAccessibilityWithOptions(next.spoken, { queue: true });');
    expect(donut).toContain('const toggle = (key: string) => say(onToggle(key));');
    expect(donut).toMatch(/say\(next\);\s*\};/);
    // Home speaks only for its own Show all in the top card.
    expect((home.match(/AccessibilityInfo\./g) ?? []).length).toBe(2);
  });

  it('a switch for a part that left the legend is forgotten, but not while a sync brings pages in (code review, garp N1)', () => {
    expect(home).toContain("const legendKeys = view ? view.items.map((i) => i.key).join(' ') : null;");
    expect(home).toContain('const mayForget = canForgetSwitches({ loaded: view !== null, syncing: app.status?.running === true, pulledOnce: Boolean(app.status?.lastOkAt) });');
    expect(home).toMatch(/useEffect\(\(\) => \{\s*if \(mayForget && legendKeys !== null\) hiddenParts\.keepOnly\(userId, legendKeys\.split\(' '\)\);\s*\}, \[userId, legendKeys, mayForget\]\);/);
  });

  it('the donut\x27s figures reach the top card only through heroFigures; nothing is written', () => {
    expect(home).not.toMatch(/shown_minor|full_minor/);
    // Nothing is written: no save, no outbox, only the in-memory switch.
    const handlers = /<ToggleDonut[\s\S]*?\/>/.exec(home)![0];
    expect(handlers).not.toMatch(/createLocal|updateLocal|deleteLocal|syncNow|db\b/);
  });

  it('the card says what a tap does', () => {
    expect(home).toContain('note="Free money per wallet, money set aside in stashes, and money lent out. Tap a part to leave it out of the chart."');
  });
});
