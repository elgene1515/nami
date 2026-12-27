// "Where your money is" with parts switched off (2026-12-26). Every legend
// item of the Home donut (each wallet, "In stashes", "Lent out", and the
// folded "Other") is a switch: a part switched off is struck through in the
// legend, has no slice, and the centre and the shares are worked out again
// from the parts still shown. Shared by the web and the phone, so both say
// the same.
//
// The top figures follow the switches (approved by the user 14:18; it
// replaces the 14:09 sum in the card): while a part is off, Have is the shown
// total and Net worth is the shown total minus what you owe, marked "Net
// worth · without Lent out" (heroFigures). What you owe never goes into the
// donut (a donut shows parts of what you have) and stays the real figure.
// This month's in, out and costs, and the "Free in wallets · In stashes ·
// Lent out" line, read the Allocation itself and stay real.
//
// The legend is the fold of the real amounts (the largest 5 and "Other (n)"),
// so switching never moves a part in or out of "Other". When the amounts
// themselves change (a new wallet, a wallet that grows or shrinks), a wallet
// can move in or out of "Other": "Other" always counts what is folded into it
// at that moment. A switch for a part that is not in the legend is ignored
// here, and Home forgets it once its data is loaded and complete
// (HiddenParts.keepOnly, canForgetSwitches): a part switched off that folds
// into "Other" or is gone (a loan paid off) shows again, and comes back
// switched on. So whatever is switched off is always struck through in the
// legend, with "Show all" under it. On the phone this tidying waits for a
// finished full sync: on a phone that has never finished one, a part that
// left the legend and came back can still be struck through (Show all is
// there), which is harmless.
import { exactSum, fold, percent, type Part } from './analytics';
import { formatMoney } from './money';

/** At most this many legend items; the rest fold into "Other (n)" (key 'other'). */
export const DONUT_MAX_PARTS = 6;

export interface DonutItem extends Part {
  /** Switched off: struck through in the legend, no slice in the donut. */
  hidden: boolean;
  /** Its chart colour, fixed by its place in the legend, so the colours never jump when a part is switched off. */
  slot: number;
  /** Its share of the shown total ("42%"); '' while it is switched off. */
  share: string;
}

export interface DonutView {
  /** The legend: largest first, "Other (n)" last when there is one. */
  items: DonutItem[];
  /** The slice sizes in legend order: each item's amount, 0 for a part switched off (no slice is drawn for 0). */
  values: number[];
  /** What the parts still shown add up to (exact, in centavos). */
  shown_minor: number;
  /** All the parts together (what you have). */
  full_minor: number;
  /** How many legend items are switched off. */
  hiddenCount: number;
  /** Every legend item is switched off. */
  allHidden: boolean;
  /** The centre: a small line, the amount (null when everything is hidden), "of <full total>" (null when nothing is off). */
  centerTop: string;
  centerValue: string | null;
  centerBottom: string | null;
  /** The centre in one sentence for screen readers, with the new net worth (kept short) when a part is off. */
  spoken: string;
  /** What you owe: the real debts, all of them (never switched off). */
  debts_minor: number;
  /** Net worth with the parts shown: shown - debts (exact; below 0 when you owe more). With nothing off, the real net worth. */
  net_shown_minor: number;
  /** "Without <short name>" (one part off) or "Without N parts" (several, or all), the centre's words; null when nothing is off. */
  without: string | null;
}

export const EVERYTHING_HIDDEN = 'Everything is hidden';

/**
 * Shorter names for the donut's middle and the hero's marker, which have room
 * for little (garp N2): "Without Lent out" instead of "Without Lent out (owed
 * to you)". The legend and the spoken line keep the full name.
 */
const SHORT_LABELS: Readonly<Record<string, string>> = { lent: 'Lent out' };

/** A part's short name: the short one when there is one, else its label. */
export function shortLabel(part: Pick<Part, 'key' | 'label'>): string {
  return SHORT_LABELS[part.key] ?? part.label;
}

/** Names in a sentence: "A", "A and B", "A, B and C". */
function names(list: readonly string[]): string {
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : (list[0] ?? '');
}

/**
 * The donut and its legend with some parts switched off. `hidden` holds the
 * keys switched off ("wallet:<id>", "stashed", "lent", "other"); keys of parts
 * not in the legend are ignored. `debts_minor` is what you owe: pass the
 * Allocation's debts_minor (both Homes do), so the net worth said here is the
 * one the hero shows (heroFigures takes Owe from the Allocation itself). Sums
 * are exact (exactSum), never floats.
 */
export function donutView(parts: readonly Part[], hidden: ReadonlySet<string>, debts_minor = 0, max = DONUT_MAX_PARTS): DonutView {
  const folded = fold(parts, max);
  const off = folded.filter((p) => hidden.has(p.key));
  const full = exactSum(folded.map((p) => p.minor));
  const shown = exactSum(folded.filter((p) => !hidden.has(p.key)).map((p) => p.minor));
  const net = exactSum([shown, -debts_minor]);
  const items: DonutItem[] = folded.map((p, slot) => {
    const isOff = hidden.has(p.key);
    return { key: p.key, label: p.label, minor: p.minor, hidden: isOff, slot, share: isOff ? '' : percent(p.minor, shown) };
  });
  const allHidden = items.length > 0 && off.length === items.length;
  const base = {
    items,
    values: items.map((i) => (i.hidden ? 0 : i.minor)),
    shown_minor: shown,
    full_minor: full,
    hiddenCount: off.length,
    allHidden,
    debts_minor,
    net_shown_minor: net,
  };
  if (!off.length) {
    // With the net worth too: after the last part comes back (or Show all) the hero is back to the real figures.
    return { ...base, centerTop: 'You have', centerValue: formatMoney(full), centerBottom: null, spoken: `You have ${formatMoney(full)}. Net worth ${formatMoney(net)}.`, without: null };
  }
  // Shown: the short name ("Without Lent out"); said: the full one.
  const without = off.length === 1 ? `Without ${shortLabel(off[0]!)}` : `Without ${off.length} parts`;
  const netSaid = `Net worth ${formatMoney(net)}.`;
  if (allHidden) {
    return {
      ...base,
      without,
      centerTop: EVERYTHING_HIDDEN,
      centerValue: null,
      centerBottom: null,
      spoken: `${EVERYTHING_HIDDEN}. ${netSaid} Show all brings every part back.`,
    };
  }
  const who = off.length === 1 ? `Without ${off[0]!.label}` : `${without} (${names(off.map((p) => p.label))})`;
  return {
    ...base,
    without,
    centerTop: without,
    centerValue: formatMoney(shown),
    centerBottom: `of ${formatMoney(full)}`,
    spoken: `${who}: ${formatMoney(shown)} of ${formatMoney(full)}. ${netSaid}`,
  };
}

/** The hero's label when nothing is off (as before the switches). */
export const HERO_LABEL = 'Net worth (what you have minus what you owe)';

export interface HeroFigures {
  /** "Net worth (what you have minus what you owe)", or "Net worth · without Lent out" while a part is off. */
  label: string;
  /** The big number: the real net worth, or the shown total minus what you owe while a part is off (can be below 0). */
  net_minor: number;
  /** Have: the real total, or the shown total while a part is off. */
  have_minor: number;
  /** Owe: always the real debts. */
  owe_minor: number;
  /** A part is off: the hero is marked and has "Show all". */
  filtered: boolean;
  /** The hero in one sentence, for screen readers (said after the hero's Show all on the phone). */
  spoken: string;
}

/**
 * The Home hero's figures (approved 14:18): exactly as before when nothing is
 * off; with a part off, Have and Net worth follow the donut (the shown total,
 * and the shown total minus what you owe, exact), Owe stays real, and the
 * label says which parts are left out, in the centre's short words.
 */
export function heroFigures(a: { net_minor: number; assets_minor: number; debts_minor: number }, view: DonutView | null): HeroFigures {
  if (!view || view.without === null) {
    return {
      label: HERO_LABEL,
      net_minor: a.net_minor,
      have_minor: a.assets_minor,
      owe_minor: a.debts_minor,
      filtered: false,
      spoken: `Net worth ${formatMoney(a.net_minor)}. Have ${formatMoney(a.assets_minor)}, owe ${formatMoney(a.debts_minor)}.`,
    };
  }
  const marker = `w${view.without.slice(1)}`;
  const net = exactSum([view.shown_minor, -a.debts_minor]);
  return {
    label: `Net worth · ${marker}`,
    net_minor: net,
    have_minor: view.shown_minor,
    owe_minor: a.debts_minor,
    filtered: true,
    spoken: `Net worth ${marker}: ${formatMoney(net)}. Have ${formatMoney(view.shown_minor)}, owe ${formatMoney(a.debts_minor)}.`,
  };
}

/**
 * The web's status lines (role=status), under the donut and in the hero: what
 * a switch or Show all led to (`said`), shown only while the screen still says
 * the same; '' once it says something else (a reload with new amounts), so a
 * reload alone is never read out (code review, garp N3).
 */
export function statusLine(said: string, spokenNow: string): string {
  return said !== '' && said === spokenNow ? said : '';
}

/**
 * Whether Home may forget the switches of parts that left the legend
 * (HiddenParts.keepOnly): only with its data loaded and complete. The web
 * passes `loaded`; the phone, which reads its own database, also passes
 * whether a sync is bringing pages in and whether a full pull has finished
 * (lastOkAt), so a half-filled database after "Download fresh" never makes it
 * forget (garp N1).
 */
export function canForgetSwitches(s: { loaded: boolean; syncing?: boolean; pulledOnce?: boolean }): boolean {
  return s.loaded && s.syncing !== true && s.pulledOnce !== false;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Which parts of the Home donut each signed-in user switched off, while the
 * app runs (in memory, like the day folds: closing the app, or a reload on
 * the web, shows every part again). Screens re-draw through subscribe and
 * forUser (React's useSyncExternalStore: the same set comes back until it
 * changes).
 */
export class HiddenParts {
  private readonly byUser = new Map<string, ReadonlySet<string>>();
  private readonly listeners = new Set<() => void>();

  /** The keys this user switched off (until keepOnly runs it may hold keys of parts that are gone: donutView ignores those). */
  forUser(userId: string): ReadonlySet<string> {
    return this.byUser.get(userId) ?? NONE;
  }

  /** Switches one part off, or back on; returns the user's new set. */
  toggle(userId: string, key: string): ReadonlySet<string> {
    const next = new Set(this.forUser(userId));
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return this.put(userId, next);
  }

  /** "Show all": every part on again for this user. */
  showAll(userId: string): ReadonlySet<string> {
    return this.put(userId, NONE);
  }

  /**
   * Forgets the switches of parts that are not in the legend any more (a
   * wallet folded into "Other", a loan paid off), so nothing switched off is
   * left out of sight. Home calls it once its data is loaded. Tells the
   * screens only when something was dropped (no re-draw loop).
   */
  keepOnly(userId: string, legendKeys: readonly string[]): ReadonlySet<string> {
    const now = this.forUser(userId);
    const next = new Set([...now].filter((k) => legendKeys.includes(k)));
    return next.size === now.size ? now : this.put(userId, next);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private put(userId: string, keys: ReadonlySet<string>): ReadonlySet<string> {
    if (keys.size) this.byUser.set(userId, keys);
    else this.byUser.delete(userId);
    for (const l of this.listeners) l();
    return this.forUser(userId);
  }
}
