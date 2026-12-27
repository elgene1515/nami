// Header and sign-out on the web (2026-12-26): the header and the menu show
// the full N<logo>MI wordmark (read as "NAMI", not expandable, not
// focusable), and every Sign out button first asks "Sign out of NAMI?" in
// NAMI's own dialog. No browser here: the decisions are checked through
// lib/signout.ts, the wiring and the dialog in the source, and the layering in
// styles.css (the lesson of the morning's logo bug: check what sits on top).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIGN_OUT_TITLE, SIGN_OUT_WEB_TEXT, SIGN_OUT_WEB_TEXT_NO_PIN } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { BACKDROP_GRACE_MS, backdropCloses, signOutStep, trapIndex, type SignOutAction } from '../src/lib/signout';

const SRC = join(__dirname, '..', 'src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
/** The source without comments, so only what the page runs is checked. */
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const css = read('styles.css');

describe('the sign-out question', () => {
  it('a Sign out button only asks; nothing signs out yet', () => {
    expect(signOutStep('idle', 'ask')).toEqual({ state: 'asking', signOut: false });
  });

  it('Cancel, Escape or a click outside keep you signed in', () => {
    for (const a of ['cancel', 'escape', 'outside'] as SignOutAction[]) {
      expect(signOutStep('asking', a), a).toEqual({ state: 'idle', signOut: false });
    }
  });

  it('only "Sign out" in the dialog signs out, and only while it asks', () => {
    expect(signOutStep('asking', 'confirm')).toEqual({ state: 'idle', signOut: true });
    expect(signOutStep('idle', 'confirm')).toEqual({ state: 'idle', signOut: false });
  });

  it('the words: "Sign out of NAMI?" and one short plain line (the PIN only for accounts with a working one)', () => {
    expect(SIGN_OUT_TITLE).toBe('Sign out of NAMI?');
    expect(SIGN_OUT_WEB_TEXT).toBe("You'll need your password or PIN to sign in again.");
    expect(SIGN_OUT_WEB_TEXT_NO_PIN).toBe("You'll need your password to sign in again.");
  });

  it('a click beside it closes it only as a whole click on the backdrop, and not as the second click of a double click (garp M1)', () => {
    const late = BACKDROP_GRACE_MS + 50;
    expect(backdropCloses({ pressedOnBackdrop: true, releasedOnBackdrop: true, msSinceOpen: late })).toBe(true);
    // A double click on Sign out: the second click lands on the new backdrop at once.
    expect(backdropCloses({ pressedOnBackdrop: true, releasedOnBackdrop: true, msSinceOpen: 120 })).toBe(false);
    expect(backdropCloses({ pressedOnBackdrop: true, releasedOnBackdrop: true, msSinceOpen: BACKDROP_GRACE_MS - 1 })).toBe(false);
    // A press that starts inside the box and ends outside (or the other way round) is not a "no".
    expect(backdropCloses({ pressedOnBackdrop: false, releasedOnBackdrop: true, msSinceOpen: late })).toBe(false);
    expect(backdropCloses({ pressedOnBackdrop: true, releasedOnBackdrop: false, msSinceOpen: late })).toBe(false);
    expect(BACKDROP_GRACE_MS).toBeGreaterThanOrEqual(250);
    expect(BACKDROP_GRACE_MS).toBeLessThanOrEqual(500);
  });

  it('Tab stays inside the dialog: it wraps at both ends, and focus from outside goes in', () => {
    expect(trapIndex(0, 2, false)).toBe(1);
    expect(trapIndex(1, 2, false)).toBe(0);
    expect(trapIndex(0, 2, true)).toBe(1);
    expect(trapIndex(1, 2, true)).toBe(0);
    expect(trapIndex(-1, 2, false)).toBe(0);
    expect(trapIndex(-1, 2, true)).toBe(1);
    expect(trapIndex(0, 0, false)).toBe(-1);
  });
});

describe('the dialog', () => {
  const ui = code('ui.tsx');
  const dialog = ui.slice(ui.indexOf('export function SignOutDialog'), ui.indexOf('export function Money'));

  it('is an alertdialog named by its title and described by its line', () => {
    expect(dialog).toContain('role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}');
    expect(dialog).toContain('<h2 id={titleId}>{SIGN_OUT_TITLE}</h2>');
    expect(dialog).toMatch(/<p id=\{textId\} className="muted">\s*\{text\}/);
  });

  it('starts with focus on Cancel; Sign out is the danger button', () => {
    expect(dialog).toContain('useEffect(() => cancel.current?.focus(), []);');
    expect(dialog).toMatch(/<button ref=\{cancel\} type="button" className="ghost" onClick=\{\(\) => onCancel\('cancel'\)\}>\s*Cancel/);
    expect(dialog).toMatch(/<button type="button" className="danger" onClick=\{onConfirm\}>\s*Sign out/);
  });

  it('Escape cancels and stops there (capture phase, so a form sheet behind does not close too: garp N1); Tab is trapped', () => {
    expect(dialog).toMatch(/if \(e\.key === 'Escape'\) \{\s*e\.preventDefault\(\);\s*e\.stopImmediatePropagation\(\);\s*cancelled\.current\('escape'\);/);
    expect(dialog).toContain("window.addEventListener('keydown', onKey, true);");
    expect(dialog).toContain("window.removeEventListener('keydown', onKey, true);");
    // Added once (the newest handler is read from a ref), not again on every redraw.
    expect(dialog).toMatch(/cancelled\.current = onCancel;[\s\S]*\}, \[\]\);/);
    // The form sheets and the menu listen in the normal (bubble) phase, after the dialog's capture listener.
    expect(code('ui.tsx')).toContain("window.addEventListener('keydown', onKey);");
    expect(dialog).toContain("if (e.key !== 'Tab' || !box.current) return;");
    expect(dialog).toContain('trapIndex(controls.indexOf(document.activeElement as HTMLElement), controls.length, e.shiftKey)');
  });

  it('a click beside it goes through backdropCloses (press and release on the backdrop, after the grace time)', () => {
    expect(dialog).toContain('pressedOnBackdrop.current = e.target === e.currentTarget;');
    expect(dialog).toMatch(/const closes = backdropCloses\(\{\s*pressedOnBackdrop: pressedOnBackdrop\.current,\s*releasedOnBackdrop: e\.target === e\.currentTarget,\s*msSinceOpen: performance\.now\(\) - openedAt\.current,/);
    expect(dialog).toContain("if (closes) onCancel('outside');");
    expect(dialog).not.toContain("onMouseDown={(e) => e.target === e.currentTarget && onCancel");
  });

  it("never uses the browser's confirm box for signing out", () => {
    // (The delete questions elsewhere still use it; they are not part of this change.)
    for (const f of ['App.tsx', 'ui.tsx', 'screens/Settings.tsx', 'lib/signout.ts']) expect(code(f), f).not.toMatch(/\bconfirm\(/);
  });

  it('sits above everything else: the highest z-index in the page, on a fixed full-screen backdrop', () => {
    const all = [...css.matchAll(/z-index:\s*(\d+)/g)].map((m) => Number(m[1]));
    const at = css.indexOf('.confirm-backdrop {');
    expect(at).toBeGreaterThan(0);
    const mine = Number(/z-index:\s*(\d+)/.exec(css.slice(at, css.indexOf('}', at)))![1]);
    expect(mine).toBe(Math.max(...all));
    expect(all.filter((z) => z === mine).length).toBe(1);
    expect(dialog).toContain('className="backdrop confirm-backdrop"');
    const backdrop = css.slice(css.indexOf('\n.backdrop {'), css.indexOf('}', css.indexOf('\n.backdrop {')));
    expect(backdrop).toMatch(/position: fixed;/);
    expect(backdrop).toMatch(/inset: 0;/);
  });
});

describe('every Sign out asks first', () => {
  const app = code('App.tsx');

  it('the header button asks (and remembers itself for focus on Cancel)', () => {
    expect(app).toMatch(/<button className="ghost small" onClick=\{\(e\) => askSignOut\(e\.currentTarget\)\}>\s*Sign out/);
  });

  it('the menu closes first, then asks; focus later goes back to the menu button', () => {
    expect(app).toMatch(/const askSignOutFromMenu = \(\) => \{\s*closeMenu\(\);\s*askSignOut\(menuButton\.current\);/);
    expect(app).toContain('onClose={closeMenu} onSignOut={askSignOutFromMenu} />');
    expect(app).toContain('<button ref={menuButton} className="ghost menu-button"');
  });

  it('Settings asks too, and only the dialog\'s Sign out reaches the real sign-out', () => {
    expect(app).toContain('<SettingsScreen theme={theme} onTheme={onTheme} onSignOut={askSignOut} />');
    expect(code('screens/Settings.tsx')).toContain('onClick={(e) => onSignOut(e.currentTarget)}');
    // In the shell, the real sign-out runs only from signOutStep's answer.
    const shell = app.slice(app.indexOf('function Shell('), app.indexOf('function Drawer('));
    expect(shell.match(/onSignOut\(\)/g)?.length).toBe(1);
    expect(shell).toContain('if (next.signOut) onSignOut();');
    expect(shell).toContain("onConfirm={() => signOutAct('confirm')}");
    expect(shell).toContain('onCancel={(how) => signOutAct(how)}');
    expect(shell).toContain('text={session.user.has_pin && !session.user.pin_locked ? SIGN_OUT_WEB_TEXT : SIGN_OUT_WEB_TEXT_NO_PIN}');
    // Cancel puts focus back where the question came from, or the menu button when that button is gone or hidden.
    expect(shell).toContain('[returnFocus.current, menuButton.current].find(isShown)?.focus()');
    expect(app).toContain('el.isConnected && el.getClientRects().length > 0');
  });

  it('a page change closes the question (it belonged to the old page)', () => {
    expect(app).toMatch(/useEffect\(\(\) => \{\s*setMenu\(false\);\s*setAsking\(false\);\s*\}, \[route\]\);/);
  });
});

describe('the brand', () => {
  it('the header and the menu show the full N<logo>MI, still the link to Home', () => {
    const app = code('App.tsx');
    expect(app).toMatch(/<a className="brand" href="#\/home">\s*<Wordmark \/>\s*<\/a>/);
    expect(app).toMatch(/<a className="brand drawer-brand" href="#\/home" onClick=\{onClose\}>\s*<Wordmark \/>\s*<\/a>/);
    expect(app).not.toMatch(/<Logo size=\{2[46]\} \/>\s*NAMI/);
    expect(css).toMatch(/\.brand \.wordmark \{\s*font-size: 1\.45rem;/);
  });

  it('the plain wordmark is read as "NAMI", not focusable and not expandable (that stays on the sign-in piece)', () => {
    const logo = code('logo.tsx');
    expect(logo).toContain('export function Wordmark({ expandable = false }');
    expect(logo).toContain("className={expandable ? 'wordmark expandable' : 'wordmark'} role=\"img\" aria-label=\"NAMI\" tabIndex={expandable ? 0 : undefined}");
    expect(code('screens/Auth.tsx')).toContain('<Wordmark expandable />');
    // The hover and focus rules all need .expandable.
    expect(css).not.toMatch(/\.brand[^{]*:hover[^{]*\.wordmark/);
  });
});
