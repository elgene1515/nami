// Narrow screens (2026-12-26): boxes that scroll sideways inside their card
// (Home's six-month chart and table and Recent activity, each History day's
// rows) instead of making the whole page scroll sideways. These are the plain
// decisions behind ScrollX (apps/web/src/ui.tsx), kept apart so they can be
// tested without a browser.

export interface ScrollEdges {
  /** What is inside is wider than the box: it scrolls sideways. */
  overflows: boolean;
  /** There is more to see on the left (scrolled away from the start). */
  left: boolean;
  /** There is more to see on the right. */
  right: boolean;
}

export const NO_EDGES: ScrollEdges = { overflows: false, left: false, right: false };

/**
 * Where a box stands, from its scroll position and sizes (scrollLeft,
 * scrollWidth, clientWidth). One pixel of slack: zoomed and high-density
 * screens round these numbers.
 */
export function scrollEdges(scrollLeft: number, scrollWidth: number, clientWidth: number): ScrollEdges {
  const overflows = scrollWidth - clientWidth > 1;
  if (!overflows) return NO_EDGES;
  return { overflows, left: scrollLeft > 1, right: scrollLeft + clientWidth < scrollWidth - 1 };
}

export function sameEdges(a: ScrollEdges, b: ScrollEdges): boolean {
  return a.overflows === b.overflows && a.left === b.left && a.right === b.right;
}

/** The scroll position that shows the far end (the newest month on the right); 0 when nothing overflows. */
export function endScrollLeft(scrollWidth: number, clientWidth: number): number {
  return Math.max(0, scrollWidth - clientWidth);
}

/**
 * Whether to show the far end now: only for a box that starts there, the
 * first time it really overflows (not while it fits: a phone turned from
 * landscape to portrait still opens on the newest month, code review).
 */
export function shouldPlaceAtEnd(startAtEnd: boolean, placed: boolean, edges: ScrollEdges): boolean {
  return startAtEnd && !placed && edges.overflows;
}

/**
 * The scrolling box's attributes: while it scrolls, a keyboard stop
 * (tabindex 0, so the arrow keys scroll it) named so ("Recent activity,
 * scrolls sideways"), as a group, not a landmark (code review: one landmark
 * per History day would bury the page's own). It stays one while it has the
 * focus, also if it stops scrolling then (a turned phone), so the focus is
 * never left on something that cannot have it. A box that fits stays a plain
 * box: no extra Tab stop on wide screens.
 */
export function regionProps(edges: ScrollEdges, label: string, focused = false): { tabIndex?: 0; role?: 'group'; 'aria-label'?: string } {
  return edges.overflows || focused ? { tabIndex: 0, role: 'group', 'aria-label': `${label}, scrolls sideways` } : {};
}
