// Final look on the web, part 2 (2026-12-26): the sign-in pages' logo piece
// is logo-sized and widens with N and MI sliding in on hover or keyboard focus
// (wide and still with reduced motion), above the form so the mouse reaches it
// (fix round 08:28), and the secondary actions are quiet text links.
// No browser here: the page source and styles.css are checked, and the
// colours through the shared design tokens both apps use.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DARK, LIGHT } from '@nami/shared/design';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(join(__dirname, '..', 'src', rel), 'utf8');
const css = read('styles.css');

/** The declarations of the rule whose selector list is exactly `selector` (inside a media block when `media` is given). */
function rule(selector: string, media?: string): string {
  let text = css;
  if (media) {
    const at = css.indexOf(media);
    expect(at, media).toBeGreaterThanOrEqual(0);
    text = css.slice(at);
  }
  // The rule whose whole selector list is `selector`: it starts a line, and the line before does not end with a comma.
  let at = -1;
  for (let i = text.indexOf(`${selector} {`); i >= 0; i = text.indexOf(`${selector} {`, i + 1)) {
    const before = text.slice(Math.max(0, i - 2), i);
    if (i === 0 || (before.endsWith('\n') && !before.startsWith(','))) {
      at = i;
      break;
    }
  }
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return text.slice(at, text.indexOf('}', at));
}

/** WCAG contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** A length in px from "200px" or "2.1rem" (16px per rem). */
const px = (v: string) => (v.endsWith('rem') ? parseFloat(v) * 16 : parseFloat(v));
/** The value of a declaration in a rule's text. */
const decl = (ruleText: string, name: string) => {
  const m = new RegExp(`(?:^|[\\s;{])${name.replace(/[-]/g, '\\-')}:\\s*([^;]+);`).exec(ruleText);
  expect(m, name).not.toBeNull();
  return m![1]!.trim();
};
/** Width / height of the logo picture (public/nami.png, from its header). */
const png = readFileSync(join(__dirname, '..', 'public', 'nami.png'));
const RATIO = png.readUInt32BE(16) / png.readUInt32BE(20);

describe('the logo piece', () => {
  it('the sign-in pages use the expandable wordmark, focusable with the name NAMI, and not a link', () => {
    const auth = read('screens/Auth.tsx');
    expect(auth).toContain('<Wordmark expandable />');
    const logo = read('logo.tsx');
    expect(logo).toMatch(/role="img" aria-label="NAMI" tabIndex=\{expandable \? 0 : undefined\}/);
    expect(logo).toContain('className="wm-n"');
    expect(logo).toContain('className="wm-mi"');
    const wordmark = logo.slice(logo.indexOf('export function Wordmark'));
    expect(wordmark).not.toMatch(/<a\b|<button\b|href=/);
  });

  it('sits above the form, so the mouse reaches it (the bug of 08:28: the same z-index let the later, see-through form take every hover)', () => {
    const piece = rule('.auth-logo');
    const panel = rule('.auth-frame > .panel');
    expect(decl(piece, 'position')).toBe('absolute');
    expect(decl(panel, 'position')).toBe('relative');
    // The form comes after the logo piece in the page, so only a higher z-index puts the piece on top.
    const auth = read('screens/Auth.tsx');
    expect(auth.indexOf('className="auth-logo"')).toBeLessThan(auth.indexOf('{body}'));
    expect(Number(decl(piece, 'z-index'))).toBeGreaterThan(Number(decl(panel, 'z-index')));
    // The outline shapes behind never take the mouse.
    expect(decl(rule('.auth-shape'), 'pointer-events')).toBe('none');
  });

  it('is logo-sized at first and widens to N<logo>MI on hover or keyboard focus, smoothly (a registered --lw)', () => {
    expect(css).toMatch(/@property --lw \{\s*syntax: '<length>';\s*inherits: true;/);
    const frame = rule('.auth-frame');
    expect(decl(frame, '--lw')).toBe('var(--lw-logo)');
    expect(decl(frame, 'transition')).toMatch(/^--lw (\d+)ms ease$/);
    const ms = Number(/--lw (\d+)ms/.exec(decl(frame, 'transition'))![1]);
    expect(ms).toBeGreaterThanOrEqual(250);
    expect(ms).toBeLessThanOrEqual(400);
    expect(decl(rule('.auth-frame:has(.auth-logo:hover, .wordmark.expandable:focus-visible)'), '--lw')).toBe('var(--lw-open)');
    // Keyboard focus only (focus-visible): a mouse click on the logo must not leave it wide after the pointer leaves.
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/:focus-within/);
    expect(px(decl(frame, '--lw-logo'))).toBeLessThan(px(decl(frame, '--lw-open')));
    expect(decl(rule('.auth-logo'), 'width')).toBe('var(--lw)');
  });

  it('the notch follows the width (one rounded rectangle); the title keeps the wide room, so it is never covered and never re-wraps', () => {
    expect(decl(rule('.auth-shape > .arm'), 'right')).toBe('calc(var(--lw) + var(--g))');
    expect(decl(rule('.auth-shape > .fillet'), 'right')).toBe('calc(var(--lw) + var(--g) - var(--f))');
    expect(decl(rule('.auth-shape > .logo-bg'), 'width')).toBe('var(--lw)');
    expect(decl(rule('.auth-frame > .panel > .panel-title'), 'padding-right')).toBe('calc(var(--lw-open) + var(--g))');
  });

  it('fits the logo alone when narrow and N<logo>MI when wide, also on narrow screens', () => {
    const frame = rule('.auth-frame');
    const small = rule('  .auth-frame', '@media (max-width: 420px)');
    const sizes = [
      { lwLogo: px(decl(frame, '--lw-logo')), lwOpen: px(decl(frame, '--lw-open')), lh: px(decl(frame, '--lh')), font: px(decl(rule('.wordmark'), 'font-size')) },
      { lwLogo: px(decl(small, '--lw-logo')), lwOpen: px(decl(small, '--lw-open')), lh: px(decl(small, '--lh')), font: px(decl(rule('  .auth-logo .wordmark', '@media (max-width: 420px)'), 'font-size')) },
    ];
    for (const s of sizes) {
      // The logo alone: a capital letter high (0.72em), shown 1.5 times larger, with 8px around it.
      const logoH = s.font * 0.72 * 1.5;
      expect(logoH * RATIO + 16).toBeLessThanOrEqual(s.lwLogo);
      expect(logoH + 16).toBeLessThanOrEqual(s.lh);
      // N<logo>MI, with generous letter widths for a bold system font (N 0.8em, MI 1.4em, spacing 0.2em).
      const word = s.font * (0.8 + 1.4 + 0.2) + s.font * 0.72 * RATIO;
      expect(word + 16).toBeLessThanOrEqual(s.lwOpen);
    }
  });

  it('shows the logo only at first: N and MI hidden, the logo larger and centred', () => {
    expect(rule('.wordmark.expandable > .wm-n')).toMatch(/opacity: 0;/);
    expect(rule('.wordmark.expandable > .wm-mi')).toMatch(/opacity: 0;/);
    expect(rule('.wordmark.expandable > .logo')).toMatch(/transform: translateX\(var\(--wm-shift\)\) scale\(1\.5\);/);
    expect(decl(rule('.auth-logo'), 'overflow')).toBe('hidden');
  });

  it('brings in N and MI on hover and on keyboard focus of the piece, in 250 to 400 ms, with a visible focus ring', () => {
    const shown = rule(
      '.auth-logo:hover .wordmark.expandable > .wm-n,\n.auth-logo:hover .wordmark.expandable > .wm-mi,\n.wordmark.expandable:focus-visible > .wm-n,\n.wordmark.expandable:focus-visible > .wm-mi',
    );
    expect(shown).toMatch(/opacity: 1;/);
    expect(shown).toMatch(/transform: none;/);
    const timing = rule('.wordmark.expandable > .wm-n,\n.wordmark.expandable > .wm-mi,\n.wordmark.expandable > .logo');
    const ms = [...timing.matchAll(/(\d+)ms/g)].map((m) => Number(m[1]));
    expect(ms.length).toBeGreaterThan(0);
    for (const t of ms) {
      expect(t).toBeGreaterThanOrEqual(250);
      expect(t).toBeLessThanOrEqual(400);
    }
    expect(decl(rule('.auth-logo:has(.wordmark.expandable:focus-visible)'), 'outline')).toBe('3px solid var(--focus)');
  });

  it('with reduced motion: the piece wide and the whole N<logo>MI, still', () => {
    const marker = '/* Reduced motion: the piece wide and the whole N<logo>MI at once';
    // Plain .auth-frame has its own rule: a browser without :has() would drop a shared list (garp-final-look N1).
    for (const sel of ['  .auth-frame', '  .auth-frame:has(.auth-logo:hover, .wordmark.expandable:focus-visible)']) {
      const wide = rule(sel, marker);
      expect(decl(wide, '--lw'), sel).toBe('var(--lw-open)');
      expect(decl(wide, 'transition'), sel).toBe('none');
    }
    expect(css).not.toMatch(/\.auth-frame,\s*\n\s*\.auth-frame:has\(/);
    const still = rule('  .wordmark.expandable > .wm-n,\n  .wordmark.expandable > .wm-mi,\n  .wordmark.expandable > .logo', marker);
    expect(still).toMatch(/opacity: 1;/);
    expect(still).toMatch(/transform: none;/);
    expect(still).toMatch(/transition: none;/);
  });

  it('keeps the piece height and the gap', () => {
    const frame = rule('.auth-frame');
    expect(decl(frame, '--lw-open')).toBe('200px');
    expect(decl(frame, '--lw-logo')).toBe('76px');
    expect(decl(frame, '--lh')).toBe('76px');
    expect(decl(frame, '--g')).toBe('8px');
  });
});

describe('secondary actions', () => {
  const auth = read('screens/Auth.tsx');

  it('are text links (class "link"), never solid buttons, with the same actions', () => {
    for (const label of ['Create an account', 'Forgot password?', 'Already have an account? Sign in', 'Back to sign in', 'Send a new code']) {
      const at = auth.indexOf(`\n          ${label}\n`);
      expect(at, label).toBeGreaterThan(0);
      const tag = auth.slice(auth.lastIndexOf('<button', at), at);
      expect(tag, label).toContain('className="link"');
      expect(tag, label).not.toMatch(/primary|ghost/);
    }
    expect(auth).not.toContain('I already have an account');
    // The main actions stay solid.
    expect(auth).toMatch(/<button type="submit" className="primary wide" disabled=\{b\.busy\}>\s*\{b\.busy \? 'Signing in…' : 'Sign in'\}/);
  });

  it('use the muted colour, underlined on hover and focus', () => {
    expect(rule('.auth-links button.link')).toMatch(/color: var\(--muted\);/);
    const hover = rule('.auth-links button.link:hover:not(:disabled),\n.auth-links button.link:focus-visible');
    expect(hover).toMatch(/text-decoration: underline;/);
  });

  it('the muted colour is readable on the panel in both themes (at least 4.5:1)', () => {
    expect(contrast(LIGHT.muted, LIGHT.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(DARK.muted, DARK.panel)).toBeGreaterThanOrEqual(4.5);
    // soft grey in light, pale in dark: never pale on a light background
    expect(contrast(LIGHT.muted, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
});
