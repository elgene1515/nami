// Stage 4: the web's CSS colours are the shared design tokens (the phone uses
// the same file), and the shared chart helpers draw what they should.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHART_DARK, CHART_LIGHT, CSS_VAR, DARK, DONUT, ICONS, LIGHT, donutArcs, initials, type Colors } from '@nami/shared/design';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/styles.css'), 'utf8');

/** The variables of the first CSS block whose selector line contains `selector`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

describe('design tokens: web CSS = shared tokens', () => {
  for (const [name, selector, colors, chart] of [
    ['light', ":root[data-theme='light'] {", LIGHT, CHART_LIGHT],
    ['dark', ":root[data-theme='dark'] {", DARK, CHART_DARK],
  ] as const) {
    it(`${name}: every colour and chart colour`, () => {
      const vars = block(selector);
      for (const key of Object.keys(colors) as Array<keyof Colors>) {
        const value = (colors as Colors)[key];
        if (!value.startsWith('#')) continue; // the backdrop is written as rgb() in CSS
        expect(vars[CSS_VAR[key]], `${name} ${CSS_VAR[key]}`).toBe(value);
      }
      chart.forEach((c, i) => expect(vars[`--chart-${i + 1}`], `${name} --chart-${i + 1}`).toBe(c));
    });
  }
});

describe('chart helpers', () => {
  it('a donut slice per positive value, none for zero, a full ring for one', () => {
    const arcs = donutArcs([3, 0, 1], DONUT.size, DONUT.ring, DONUT.gap);
    expect(arcs[0]).toMatch(/^M[\d. ]+A/);
    expect(arcs[1]).toBe('');
    expect(arcs[2]).toMatch(/^M/);
    // The bigger slice takes the long way round (large-arc flag 1), the smaller one not.
    expect(arcs[0]).toContain(' 0 1 1 ');
    expect(arcs[2]).toContain(' 0 0 1 ');
    const ring = donutArcs([5], DONUT.size, DONUT.ring);
    expect(ring[0]!.match(/M/g)).toHaveLength(2); // outer circle and the hole
    expect(donutArcs([0, 0], DONUT.size, DONUT.ring)).toEqual(['', '']);
  });

  it('initials for the menu avatar', () => {
    expect(initials('demo@nami.local')).toBe('D');
    expect(initials('Ana Cruz')).toBe('AC');
    expect(initials('maria.de.la.cruz@x.ph')).toBe('MC');
    expect(initials('')).toBe('?');
  });

  it('every icon is a path on the 24 grid', () => {
    for (const [name, d] of Object.entries(ICONS)) expect(d, name).toMatch(/^M[\d.]/);
  });
});
