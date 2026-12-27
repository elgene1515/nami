// The theme choices, without React Native (settings.ts and the tests use
// them; theme.tsx gives them to the screens).

export type ThemeChoice = 'system' | 'light' | 'dark';
export const THEME_CHOICES: ReadonlyArray<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System default' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function isThemeChoice(v: unknown): v is ThemeChoice {
  return v === 'system' || v === 'light' || v === 'dark';
}

/**
 * Whether the screen counts as signed in for the theme rule (stage 4 polish):
 * the app's pages once this phone's data is open, and the loading screen while
 * a stored sign-in opens. The sign-in screens follow the phone's own setting.
 */
export function showsSignedIn(ready: boolean, dataOpen: boolean, storedSignIn: boolean): boolean {
  return dataOpen || (!ready && storedSignIn);
}
