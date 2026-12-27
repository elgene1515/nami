// Header and sign-out on the phone (2026-12-26): the menu's brand is the full
// N<logo>MI (read as "NAMI", still, no tap), and both sign-out questions (the
// menu and Settings) use the shared wording "Sign out of NAMI?" with Cancel
// and Sign out (marked destructive: red on iOS, Android's usual buttons).
// No phone here: the source is checked.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIGN_OUT_PHONE_TEXT, SIGN_OUT_TITLE } from '@nami/shared';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');

describe('the sign-out question on the phone', () => {
  it('says "Sign out of NAMI?" and that the data and unsynced changes stay on this phone', () => {
    expect(SIGN_OUT_TITLE).toBe('Sign out of NAMI?');
    expect(SIGN_OUT_PHONE_TEXT).toBe('Your data and any unsynced changes stay on this phone for your next sign-in.');
  });

  it('askSignOut: the system question with Cancel and a destructive Sign out (red on iOS) that signs out', () => {
    const ask = code('src/ui/signout.ts');
    expect(ask).toMatch(
      /Alert\.alert\(SIGN_OUT_TITLE, SIGN_OUT_PHONE_TEXT, \[\s*\{ text: 'Cancel', style: 'cancel' \},\s*\{ text: 'Sign out', style: 'destructive', onPress: onConfirm \},\s*\]\);/,
    );
  });

  it('the menu and Settings both ask with it; no other sign-out wording is left', () => {
    const app = code('App.tsx');
    const settings = code('src/screens/Settings.tsx');
    expect(app).toMatch(/askSignOut\(\(\) => \{\s*onClose\(\);\s*void app\.signOut\(\);\s*\}\)/);
    expect(settings).toContain('onPress={() => askSignOut(() => void app.signOut())}');
    for (const [name, text] of [
      ['App.tsx', app],
      ['Settings.tsx', settings],
    ] as const) {
      expect(text, name).not.toContain("'Sign out?'");
      expect(text.match(/app\.signOut\(\)/g)?.length, name).toBe(1);
    }
  });
});

describe('the menu brand', () => {
  it('is the full N<logo>MI in the accent colour, read as "NAMI"', () => {
    const logo = code('src/ui/logo.tsx');
    const brand = logo.slice(logo.indexOf('export function Brand'));
    expect(brand).toContain('accessible accessibilityRole="header" accessibilityLabel="NAMI"');
    expect(brand).toMatch(/>\s*N\s*<\/Text>[\s\S]*<Logo size=\{cap\} \/>[\s\S]*>\s*MI\s*<\/Text>/);
    expect(brand).not.toContain('NAMI\n');
    expect(code('App.tsx')).toContain('<Brand color={c.accent} />');
  });

  it('is still: no animation and no tap (the animated wordmark stays on the sign-in piece)', () => {
    const logo = code('src/ui/logo.tsx');
    const brand = logo.slice(logo.indexOf('export function Brand'));
    expect(brand).not.toMatch(/Animated|Pressable|onPress|useWordmarkMotion/);
    expect(code('src/ui/authframe.tsx')).toContain('<Wordmark size={wordmarkSize} color={c.accent} motion={motion} />');
  });
});
