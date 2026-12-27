// Signing out asks first (2026-12-26): the header's Sign out, the menu's and
// Settings' all open the same small dialog (ui.tsx SignOutDialog). These are
// its decisions, kept apart from the page so the tests can check them.

export type SignOutState = 'idle' | 'asking';
/** ask: a Sign out button; cancel: the Cancel button; escape: the Escape key; outside: a click beside the dialog; confirm: its Sign out button. */
export type SignOutAction = 'ask' | 'cancel' | 'escape' | 'outside' | 'confirm';

/**
 * The next state after an action, and whether to sign out now. Only "confirm"
 * while asking signs out; everything else keeps you signed in.
 */
export function signOutStep(state: SignOutState, action: SignOutAction): { state: SignOutState; signOut: boolean } {
  if (action === 'ask') return { state: 'asking', signOut: false };
  if (state !== 'asking') return { state: 'idle', signOut: false };
  return { state: 'idle', signOut: action === 'confirm' };
}

/** A click beside the dialog this soon after it opened is the second click of a double click on Sign out, not a "no". */
export const BACKDROP_GRACE_MS = 300;

/**
 * Whether a click beside the dialog closes it (garp-header-signout M1): only a
 * whole click that both starts and ends on the backdrop, and not within
 * BACKDROP_GRACE_MS of the dialog opening (a double click on Sign out would
 * otherwise open it and close it at once).
 */
export function backdropCloses(o: { pressedOnBackdrop: boolean; releasedOnBackdrop: boolean; msSinceOpen: number }): boolean {
  return o.pressedOnBackdrop && o.releasedOnBackdrop && o.msSinceOpen >= BACKDROP_GRACE_MS;
}

/**
 * Tab inside the dialog: the index of the control to focus next, wrapping at
 * both ends (Tab after the last goes to the first, Shift+Tab before the first
 * goes to the last). `current` -1: focus is outside the dialog, so it goes in.
 */
export function trapIndex(current: number, count: number, back: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return back ? count - 1 : 0;
  return back ? (current - 1 + count) % count : (current + 1) % count;
}
