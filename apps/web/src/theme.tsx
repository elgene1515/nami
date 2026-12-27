// Light, dark or the system's setting (the user's request, 2026-12-22).
// index.html sets the theme before the page draws (no flash of the wrong
// theme); this keeps it in step afterwards and when the system switches.
import { shownThemeChoice } from '@nami/shared/design';
import { useEffect, useState } from 'react';

export type ThemeChoice = 'light' | 'dark' | 'system';
export type Theme = 'light' | 'dark';

/** Kept per browser (index.html reads the same key). */
export const THEME_KEY = 'nami.theme';

export const THEME_LABEL: Record<ThemeChoice, string> = { light: 'Light', dark: 'Dark', system: 'System default' };

/** The saved choice; anything unknown or missing means "system". */
export function readThemeChoice(storage: Pick<Storage, 'getItem'> | null): ThemeChoice {
  let v: string | null = null;
  try {
    v = storage?.getItem(THEME_KEY) ?? null;
  } catch {
    v = null;
  }
  return v === 'light' || v === 'dark' ? v : 'system';
}

/** The theme to draw: the choice, or the system's when the choice is "system". */
export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): Theme {
  return choice === 'system' ? (systemPrefersDark ? 'dark' : 'light') : choice;
}

const THEME_COLOR: Record<Theme, string> = { light: '#0f766e', dark: '#111a1f' };

/** Puts the theme on <html> (CSS reads data-theme) and tells the browser for its own controls. */
export function applyTheme(doc: Pick<Document, 'documentElement' | 'querySelector'>, theme: Theme): void {
  doc.documentElement.dataset.theme = theme;
  doc.documentElement.style.colorScheme = theme;
  doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The current choice and a setter that saves it; follows the system and other
 * tabs live. Signed out, the page follows the device's setting whatever the
 * choice (stage 4 polish: the sign-in screens have no theme picker).
 */
export function useTheme(signedIn: boolean): [ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(() => readThemeChoice(storage()));
  const shown = shownThemeChoice(choice, signedIn);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => applyTheme(document, resolveTheme(shown, mq.matches));
    apply();
    if (shown !== 'system') return;
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [shown]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_KEY || e.key === null) setChoice(readThemeChoice(storage()));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const choose = (c: ThemeChoice) => {
    setChoice(c);
    try {
      storage()?.setItem(THEME_KEY, c);
    } catch {
      /* private mode: the choice lasts for this page only */
    }
  };
  return [choice, choose];
}

/** The theme picker in the header and the menu (signed in only). */
export function ThemeSwitch({ choice, onChange }: { choice: ThemeChoice; onChange: (c: ThemeChoice) => void }) {
  return (
    <select className="theme-switch" aria-label="Theme" value={choice} onChange={(e) => onChange(e.target.value as ThemeChoice)}>
      {(['system', 'light', 'dark'] as const).map((c) => (
        <option key={c} value={c}>
          {THEME_LABEL[c]}
        </option>
      ))}
    </select>
  );
}
