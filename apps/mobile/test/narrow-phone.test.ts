// Narrow screens on the phone (2026-12-26): Home's chart card and Recent
// activity, and Activity's day groups, were checked for sideways overflow.
// They do not overflow, so they get no sideways scrolling: these tests pin the
// reasons, so a later change that would make them overflow is caught here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const code = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const charts = code('src/ui/charts.tsx');
const kit = code('src/ui/kit.tsx');
const activity = code('src/screens/Transactions.tsx');
const flow = /export function FlowColumns\([\s\S]*?\n\}\n/.exec(charts)![0];
const row = /export function Row\([\s\S]*?\n\}\n/.exec(kit)![0];

describe('the phone screens fit a narrow screen (no sideways scrolling needed)', () => {
  it('the six-month chart scales to the card, and the table\x27s five columns share the width', () => {
    expect(flow).toContain('<Svg width="100%"');
    expect(flow).toContain("<View style={{ flexDirection: 'row', width: '100%' }}>");
    expect(charts).toMatch(/cell: \{ flex: 1, fontSize: 12 \}/);
    expect(flow).not.toMatch(/ScrollView|minWidth/);
  });

  it('a row (Recent activity, a day\x27s entries): the text side takes what is left, the amount keeps its own width', () => {
    expect(row).toContain('<View style={{ flex: 1, paddingRight: 8 }}>');
    expect(row).toMatch(/fontSize: 16, fontWeight: '500' \}\} numberOfLines=\{1\}>/);
    expect(row).toMatch(/fontSize: 13, marginTop: 2 \}\} numberOfLines=\{2\}>/);
    expect(row).toContain('{right}');
  });

  it('a day header: the label side takes what is left (and wraps), the day\x27s net keeps its own width', () => {
    expect(activity).toMatch(/dayHead: \{ flexDirection: 'row', alignItems: 'center',/);
    expect(activity).toMatch(/<\/Text>\s*<View style=\{\{ flex: 1 \}\}>\s*<Text style=\{\{ color: c\.text, fontWeight: '700', fontSize: 15 \}\}>\{label\}<\/Text>/);
  });
});
