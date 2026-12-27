// "Where your money is" with parts switched off (2026-12-26): the donut, its
// centre and the shares are worked out again from the parts still shown,
// with exact sums; the real figures (Allocation) never change; the choice is
// kept per user while the app runs.
import { describe, expect, it, vi } from 'vitest';
import { DONUT, donutArcs } from '../src/design';
import {
  allocation,
  canForgetSwitches,
  donutView,
  DONUT_MAX_PARTS,
  EVERYTHING_HIDDEN,
  formatMoney,
  HERO_LABEL,
  heroFigures,
  HiddenParts,
  shortLabel,
  statusLine,
  type Part,
} from '../src/index';

const cash: Part = { key: 'wallet:cash', label: 'Cash', minor: 30_000 };
const bank: Part = { key: 'wallet:bank', label: 'Bank', minor: 10_000 };
const stashed: Part = { key: 'stashed', label: 'In stashes', minor: 50_000 };
const lent: Part = { key: 'lent', label: 'Lent out (owed to you)', minor: 10_000 };
const parts = [stashed, cash, bank, lent];
const off = (...keys: string[]) => new Set(keys);

describe('donutView: nothing switched off', () => {
  it('is the full donut: "You have" and the total, every share of the total', () => {
    const v = donutView(parts, off());
    expect(v.items.map((i) => i.key)).toEqual(['stashed', 'wallet:cash', 'wallet:bank', 'lent']);
    expect(v.items.map((i) => i.share)).toEqual(['50%', '30%', '10%', '10%']);
    expect(v.items.every((i) => !i.hidden)).toBe(true);
    expect(v.full_minor).toBe(100_000);
    expect(v.shown_minor).toBe(100_000);
    expect(v.hiddenCount).toBe(0);
    expect(v.allHidden).toBe(false);
    expect([v.centerTop, v.centerValue, v.centerBottom]).toEqual(['You have', formatMoney(100_000), null]);
    // With no debts the net worth is the total; it is said too (code review: after the last part comes back, the hero is real again).
    expect(v.spoken).toBe(`You have ${formatMoney(100_000)}. Net worth ${formatMoney(100_000)}.`);
    expect(donutView(parts, off(), 30_000).spoken).toBe('You have ₱1,000.00. Net worth ₱700.00.');
  });
});

describe('donutView: one part switched off', () => {
  it('"Without <label>", the shown amount, "of <full total>"; shares of the shown total', () => {
    const v = donutView(parts, off('lent'));
    // The middle has room for little: the short name (garp N2); the legend keeps the full one.
    expect(v.centerTop).toBe('Without Lent out');
    expect(v.items.find((i) => i.key === 'lent')!.label).toBe('Lent out (owed to you)');
    expect(v.centerValue).toBe(formatMoney(90_000));
    expect(v.centerBottom).toBe(`of ${formatMoney(100_000)}`);
    // Said: the full name, and the new net worth, kept short.
    expect(v.spoken).toBe(`Without Lent out (owed to you): ${formatMoney(90_000)} of ${formatMoney(100_000)}. Net worth ${formatMoney(90_000)}.`);
    expect(v.hiddenCount).toBe(1);
    // 50,000 / 90,000 = 56%, 30,000 / 90,000 = 33%, 10,000 / 90,000 = 11%
    expect(v.items.map((i) => i.share)).toEqual(['56%', '33%', '11%', '']);
    expect(v.items.find((i) => i.key === 'lent')!.hidden).toBe(true);
  });

  it('sums are exact centavos, never floats (0.10 + 0.20 is 0.30)', () => {
    const tiny = [
      { key: 'a', label: 'A', minor: 10 },
      { key: 'b', label: 'B', minor: 20 },
      { key: 'c', label: 'C', minor: 7 },
    ];
    const v = donutView(tiny, off('c'));
    expect(v.shown_minor).toBe(30);
    expect(v.centerValue).toBe('₱0.30');
    expect(v.centerBottom).toBe('of ₱0.37');
    // Near the top of the safe range, still exact.
    const big = [
      { key: 'x', label: 'X', minor: Number.MAX_SAFE_INTEGER - 5 },
      { key: 'y', label: 'Y', minor: 3 },
      { key: 'z', label: 'Z', minor: 2 },
    ];
    const w = donutView(big, off('z'));
    expect(w.shown_minor).toBe(Number.MAX_SAFE_INTEGER - 2);
    expect(w.full_minor).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('donutView: several parts switched off', () => {
  it('"Without N parts"; the spoken line names them', () => {
    const v = donutView(parts, off('lent', 'stashed'));
    expect(v.centerTop).toBe('Without 2 parts');
    expect(v.centerValue).toBe(formatMoney(40_000));
    expect(v.centerBottom).toBe(`of ${formatMoney(100_000)}`);
    expect(v.spoken).toBe(`Without 2 parts (In stashes and Lent out (owed to you)): ${formatMoney(40_000)} of ${formatMoney(100_000)}. Net worth ${formatMoney(40_000)}.`);
    expect(v.items.map((i) => i.share)).toEqual(['', '75%', '25%', '']);
    expect(donutView(parts, off('lent', 'stashed', 'wallet:bank')).spoken).toContain('(In stashes, Bank and Lent out (owed to you))');
  });
});

describe('donutView: everything switched off', () => {
  it('"Everything is hidden", no amount, no slice', () => {
    const v = donutView(parts, off('lent', 'stashed', 'wallet:cash', 'wallet:bank'));
    expect(v.allHidden).toBe(true);
    expect(v.hiddenCount).toBe(4);
    expect(v.centerTop).toBe(EVERYTHING_HIDDEN);
    expect(EVERYTHING_HIDDEN).toBe('Everything is hidden');
    expect(v.centerValue).toBeNull();
    expect(v.centerBottom).toBeNull();
    expect(v.shown_minor).toBe(0);
    expect(v.spoken).toBe('Everything is hidden. Net worth ₱0.00. Show all brings every part back.');
    expect(v.values).toEqual([0, 0, 0, 0]);
    expect(donutArcs(v.values, DONUT.size, DONUT.ring, DONUT.gap)).toEqual(['', '', '', '']);
  });

  it('no parts at all is not "everything hidden"', () => {
    const v = donutView([], off('lent'));
    expect(v.allHidden).toBe(false);
    expect(v.items).toEqual([]);
    expect(v.hiddenCount).toBe(0);
  });
});

describe('what the donut draws (what the user sees)', () => {
  it('a part switched off really leaves the donut: no slice for it, the rest fill the ring', () => {
    const v = donutView(parts, off('stashed'));
    const arcs = donutArcs(v.values, DONUT.size, DONUT.ring, DONUT.gap);
    expect(arcs[0]).toBe(''); // In stashes: no path drawn
    expect(arcs.slice(1).every((d) => d.length > 0)).toBe(true);
    // The shown slices share the whole ring: the same arcs as a donut of only those parts.
    expect(arcs.slice(1)).toEqual(donutArcs([30_000, 10_000, 10_000], DONUT.size, DONUT.ring, DONUT.gap));
  });

  it('one part left draws a full ring', () => {
    const v = donutView(parts, off('stashed', 'wallet:bank', 'lent'));
    const arcs = donutArcs(v.values, DONUT.size, DONUT.ring, DONUT.gap);
    expect(arcs.filter(Boolean)).toHaveLength(1);
    expect((arcs[1]!.match(/Z/g) ?? []).length).toBe(2); // outer and inner circle
  });

  it('colours stay put: each item keeps its slot when others are switched off', () => {
    const slots = donutView(parts, off()).items.map((i) => [i.key, i.slot]);
    expect(donutView(parts, off('stashed', 'wallet:cash')).items.map((i) => [i.key, i.slot])).toEqual(slots);
  });

  it('switching never reorders the legend', () => {
    const order = donutView(parts, off()).items.map((i) => i.key);
    expect(donutView(parts, off('stashed')).items.map((i) => i.key)).toEqual(order);
    expect(donutView(parts, off('stashed', 'lent', 'wallet:bank')).items.map((i) => i.key)).toEqual(order);
  });
});

describe('the folded "Other"', () => {
  const many: Part[] = [
    { key: 'wallet:a', label: 'A', minor: 9_000 },
    { key: 'wallet:b', label: 'B', minor: 8_000 },
    { key: 'wallet:c', label: 'C', minor: 7_000 },
    { key: 'wallet:d', label: 'D', minor: 6_000 },
    { key: 'stashed', label: 'In stashes', minor: 5_000 },
    { key: 'wallet:e', label: 'E', minor: 300 },
    { key: 'wallet:f', label: 'F', minor: 200 },
    { key: 'lent', label: 'Lent out (owed to you)', minor: 100 },
  ];

  it('more than 6 parts: the largest 5 and "Other (3)", one switch for the rest', () => {
    expect(DONUT_MAX_PARTS).toBe(6);
    const v = donutView(many, off());
    expect(v.items).toHaveLength(6);
    expect(v.items[5]).toMatchObject({ key: 'other', label: 'Other (3)', minor: 600 });
    const w = donutView(many, off('other'));
    expect(w.centerTop).toBe('Without Other (3)');
    expect(w.shown_minor).toBe(35_000);
    expect(w.full_minor).toBe(35_600);
    expect(w.values[5]).toBe(0);
  });

  it('a switch for a part folded into "Other" is ignored ("Other" counts what is in it)', () => {
    const v = donutView(many, off('lent', 'wallet:e'));
    expect(v.hiddenCount).toBe(0);
    expect(v.centerTop).toBe('You have');
    expect(v.items[5]!.minor).toBe(600);
  });

  it('when the fold goes away, "Other" switched off is ignored and its parts show on their own', () => {
    const fewer = many.slice(0, 6); // 6 parts: no "Other"
    const v = donutView(fewer, off('other'));
    expect(v.items.map((i) => i.key)).not.toContain('other');
    expect(v.hiddenCount).toBe(0);
    expect(v.shown_minor).toBe(35_300);
  });
});

describe('a part that no longer exists', () => {
  it('is ignored: a wallet that is gone, a loan paid off', () => {
    const v = donutView([cash, bank], off('wallet:gone', 'lent'));
    expect(v.hiddenCount).toBe(0);
    expect(v.centerTop).toBe('You have');
    expect(v.shown_minor).toBe(40_000);
    expect(v.items.every((i) => !i.hidden)).toBe(true);
  });
});

describe('view only: the real figures never change', () => {
  it('the Allocation (net worth, have, owe, the free/stashes/lent line) is the same before and after', () => {
    const a = allocation(
      [
        { id: 'w1', name: 'Cash', balance_minor: 50_000, stashed_minor: 20_000 },
        { id: 'w2', name: 'Card', balance_minor: -5_000, stashed_minor: 0 },
      ],
      [{ id: 'l1', direction: 'lent', counterparty_name: 'Ana', outstanding_minor: 7_000 }],
    );
    const before = JSON.parse(JSON.stringify(a)) as typeof a;
    const v = donutView(a.parts, off('lent', 'stashed'));
    expect(v.shown_minor).toBe(30_000);
    expect(a).toEqual(before);
    expect([a.net_minor, a.assets_minor, a.debts_minor]).toEqual([52_000, 57_000, 5_000]);
    expect([a.available_minor, a.stashed_minor, a.lent_minor]).toEqual([30_000, 20_000, 7_000]);
  });

  it('does not change the parts or the set it is given', () => {
    const input = parts.map((p) => ({ ...p }));
    const hidden = off('lent');
    donutView(input, hidden);
    expect(input).toEqual(parts);
    expect([...hidden]).toEqual(['lent']);
  });
});

describe('the hero follows the switches (approved 14:18): Have and Net worth, marked; Owe stays real', () => {
  const real = { net_minor: 70_000, assets_minor: 100_000, debts_minor: 30_000 };
  const hero = (...keys: string[]) => heroFigures(real, donutView(parts, off(...keys), real.debts_minor));

  it('nothing off: exactly as before (the same label and the real figures, no Show all)', () => {
    expect(hero()).toEqual({
      label: 'Net worth (what you have minus what you owe)',
      net_minor: 70_000,
      have_minor: 100_000,
      owe_minor: 30_000,
      filtered: false,
      spoken: 'Net worth ₱700.00. Have ₱1,000.00, owe ₱300.00.',
    });
    expect(HERO_LABEL).toBe('Net worth (what you have minus what you owe)');
    // Before the data is there (no donut yet): the real figures too.
    expect(heroFigures(real, null)).toMatchObject({ net_minor: 70_000, have_minor: 100_000, filtered: false });
  });

  it('one part off: Have = the shown total, Net worth = shown - owe, Owe real; marked with the short name', () => {
    expect(hero('lent')).toEqual({
      label: 'Net worth · without Lent out',
      net_minor: 60_000,
      have_minor: 90_000,
      owe_minor: 30_000,
      filtered: true,
      spoken: 'Net worth without Lent out: ₱600.00. Have ₱900.00, owe ₱300.00.',
    });
    expect(shortLabel({ key: 'lent', label: 'Lent out (owed to you)' })).toBe('Lent out');
    expect(shortLabel({ key: 'wallet:x', label: 'GCash' })).toBe('GCash');
  });

  it('several parts off: "· without N parts"', () => {
    expect(hero('lent', 'stashed')).toMatchObject({ label: 'Net worth · without 2 parts', net_minor: 10_000, have_minor: 40_000, owe_minor: 30_000 });
  });

  it('everything off: Have 0, Net worth = minus what you owe', () => {
    expect(hero('lent', 'stashed', 'wallet:cash', 'wallet:bank')).toMatchObject({ label: 'Net worth · without 4 parts', net_minor: -30_000, have_minor: 0, owe_minor: 30_000 });
  });

  it('below 0 when you owe more than what is shown: the minus sign is in the words too', () => {
    const h = heroFigures({ net_minor: 40_000, assets_minor: 100_000, debts_minor: 60_000 }, donutView(parts, off('stashed', 'wallet:cash'), 60_000));
    expect(h.net_minor).toBe(-40_000);
    expect(formatMoney(h.net_minor)).toBe('-₱400.00');
    expect(h.spoken).toContain('Net worth without 2 parts: -₱400.00.');
  });

  it('exact centavos, never floats, up to the edge of the safe range; the same as the donut\x27s net', () => {
    const tiny = [
      { key: 'a', label: 'A', minor: 10 },
      { key: 'b', label: 'B', minor: 20 },
      { key: 'c', label: 'C', minor: 7 },
    ];
    const v = donutView(tiny, off('c'), 7);
    expect(heroFigures({ net_minor: 30, assets_minor: 37, debts_minor: 7 }, v)).toMatchObject({ net_minor: 23, have_minor: 30 });
    expect(v.net_shown_minor).toBe(23);
    const big = [
      { key: 'x', label: 'X', minor: Number.MAX_SAFE_INTEGER - 5 },
      { key: 'y', label: 'Y', minor: 5 },
    ];
    const w = donutView(big, off('y'), Number.MAX_SAFE_INTEGER);
    expect(heroFigures({ net_minor: 0, assets_minor: Number.MAX_SAFE_INTEGER, debts_minor: Number.MAX_SAFE_INTEGER }, w).net_minor).toBe(-5);
  });

  it('with a real Allocation: nothing off gives its own figures, which never change', () => {
    const a = allocation(
      [
        { id: 'w1', name: 'Cash', balance_minor: 50_000, stashed_minor: 20_000 },
        { id: 'w2', name: 'Card', balance_minor: -5_000, stashed_minor: 0 },
      ],
      [
        { id: 'l1', direction: 'lent', counterparty_name: 'Ana', outstanding_minor: 7_000 },
        { id: 'l2', direction: 'borrowed', counterparty_name: 'Ben', outstanding_minor: 2_000 },
      ],
    );
    const before = JSON.parse(JSON.stringify(a)) as typeof a;
    expect(heroFigures(a, donutView(a.parts, off(), a.debts_minor))).toMatchObject({ net_minor: a.net_minor, have_minor: a.assets_minor, owe_minor: a.debts_minor, filtered: false });
    const h = heroFigures(a, donutView(a.parts, off('lent'), a.debts_minor));
    expect(h).toMatchObject({ net_minor: 50_000 - 7_000, have_minor: 50_000, owe_minor: 7_000 }); // Owe: the card and the borrowed loan
    expect(a).toEqual(before);
    // The free / stashes / lent line reads the Allocation: still 30,000 / 20,000 / 7,000.
    expect([a.available_minor, a.stashed_minor, a.lent_minor]).toEqual([30_000, 20_000, 7_000]);
  });

  it('Show all from the hero clears the card too: one memory for both', () => {
    const m = new HiddenParts();
    m.toggle('u1', 'lent');
    expect(heroFigures(real, donutView(parts, m.forUser('u1'), 30_000)).filtered).toBe(true);
    m.showAll('u1'); // the hero's button
    const v = donutView(parts, m.forUser('u1'), 30_000); // what the card draws
    expect(v.hiddenCount).toBe(0);
    expect(heroFigures(real, v).filtered).toBe(false);
  });

  it('the 14:09 sum and hero line are gone from the view', () => {
    const v = donutView(parts, off('lent'), 30_000) as unknown as Record<string, unknown>;
    expect(v).not.toHaveProperty('netLine');
    expect(v).not.toHaveProperty('netNote');
  });
});

describe('screen helpers as plain functions (garp N3)', () => {
  it('statusLine: what a switch led to, only while the chart still says it', () => {
    const said = 'Without Cash: ₱700.00 of ₱1,000.00. Net worth ₱400.00.';
    expect(statusLine('', 'You have ₱1,000.00. Net worth ₱700.00.')).toBe(''); // drawn, nothing switched: silent
    expect(statusLine(said, said)).toBe(said); // just switched
    expect(statusLine(said, 'Without Cash: ₱750.00 of ₱1,050.00. Net worth ₱450.00.')).toBe(''); // a reload with new amounts: silent
  });

  it('canForgetSwitches: only with the data loaded and complete', () => {
    expect(canForgetSwitches({ loaded: false })).toBe(false); // the web while loading
    expect(canForgetSwitches({ loaded: true })).toBe(true); // the web, loaded
    expect(canForgetSwitches({ loaded: true, syncing: true, pulledOnce: true })).toBe(false); // the phone, pages still arriving
    expect(canForgetSwitches({ loaded: true, syncing: false, pulledOnce: false })).toBe(false); // the phone after "Download fresh", before the pull ends
    expect(canForgetSwitches({ loaded: true, syncing: false, pulledOnce: true })).toBe(true);
  });
});

describe('HiddenParts.keepOnly: switches of parts that left the legend are forgotten (code review)', () => {
  it('a hidden wallet that folds into "Other" shows again and is not hidden when it comes back', () => {
    const m = new HiddenParts();
    m.toggle('u1', 'wallet:bank');
    m.toggle('u1', 'lent');
    // Bank now folds into "Other": its switch is dropped, Lent out stays off.
    expect([...m.keepOnly('u1', ['stashed', 'wallet:cash', 'lent', 'other'])]).toEqual(['lent']);
    // Bank back on its own line: shown.
    expect(donutView(parts, m.forUser('u1')).items.find((i) => i.key === 'wallet:bank')!.hidden).toBe(false);
  });

  it('a loan paid off: "Lent out" leaves the legend and its switch with it', () => {
    const m = new HiddenParts();
    m.toggle('u1', 'lent');
    m.keepOnly('u1', ['wallet:cash', 'wallet:bank']);
    expect(m.forUser('u1').size).toBe(0);
    expect(donutView(parts, m.forUser('u1')).centerTop).toBe('You have');
  });

  it('only tells the screens when something was dropped (no re-draw loop), and only for that user', () => {
    const m = new HiddenParts();
    m.toggle('u1', 'lent');
    m.toggle('u2', 'wallet:x');
    const heard = vi.fn();
    m.subscribe(heard);
    const before = m.forUser('u1');
    expect(m.keepOnly('u1', ['lent', 'stashed'])).toBe(before);
    expect(heard).not.toHaveBeenCalled();
    m.keepOnly('u1', ['stashed']);
    expect(heard).toHaveBeenCalledTimes(1);
    expect([...m.forUser('u2')]).toEqual(['wallet:x']);
  });
});

describe('HiddenParts: remembered per user while the app runs', () => {
  it('switch off, back on, Show all', () => {
    const m = new HiddenParts();
    expect(m.forUser('u1').size).toBe(0);
    expect([...m.toggle('u1', 'lent')]).toEqual(['lent']);
    expect([...m.toggle('u1', 'stashed')].sort()).toEqual(['lent', 'stashed']);
    expect([...m.toggle('u1', 'lent')]).toEqual(['stashed']);
    expect(m.showAll('u1').size).toBe(0);
    expect(donutView(parts, m.forUser('u1')).centerTop).toBe('You have');
  });

  it('each signed-in user has their own; a new start (a new store) has none', () => {
    const m = new HiddenParts();
    m.toggle('u1', 'lent');
    expect(m.forUser('u2').size).toBe(0);
    m.toggle('u2', 'stashed');
    expect([...m.forUser('u1')]).toEqual(['lent']);
    expect([...m.forUser('u2')]).toEqual(['stashed']);
    m.showAll('u2');
    expect([...m.forUser('u1')]).toEqual(['lent']);
    expect(new HiddenParts().forUser('u1').size).toBe(0);
  });

  it('the store alone keeps a key of a part that is gone (donutView ignores it); Show all clears it', () => {
    const m = new HiddenParts();
    m.toggle('u1', 'lent');
    expect(donutView([cash, bank], m.forUser('u1')).hiddenCount).toBe(0); // the loan is paid off
    expect(donutView(parts, m.forUser('u1')).centerTop).toBe('Without Lent out'); // a new loan
    m.showAll('u1');
    expect(donutView(parts, m.forUser('u1')).hiddenCount).toBe(0);
  });

  it('screens re-draw: listeners hear every change, and the same set comes back until it changes', () => {
    const m = new HiddenParts();
    const heard = vi.fn();
    const stop = m.subscribe(heard);
    const first = m.forUser('u1');
    expect(m.forUser('u1')).toBe(first);
    m.toggle('u1', 'lent');
    const second = m.forUser('u1');
    expect(second).not.toBe(first);
    expect(m.forUser('u1')).toBe(second);
    m.showAll('u1');
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    m.toggle('u1', 'lent');
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
