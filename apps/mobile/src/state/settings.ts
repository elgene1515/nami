// What the phone remembers between starts, in the device's secure storage
// (expo-secure-store): the API address, the session, the theme choice and
// which sections are folded away (stage 4 polish).
import { FOLDS_KEY, foldsText, parseFolds, type Folds } from '@nami/shared';
import * as SecureStore from 'expo-secure-store';
import type { User } from '../sync/api';
import { isThemeChoice, type ThemeChoice } from '../ui/theme-choice';

const KEY = { apiUrl: 'nami.api_url', session: 'nami.session', theme: 'nami.theme', folds: FOLDS_KEY } as const;

export interface Session {
  /** null after the server said the sign-in expired (the user and email stay for the next sign-in). */
  token: string | null;
  user: User;
}

export interface Stored {
  apiUrl: string | null;
  session: Session | null;
  theme: ThemeChoice;
  folds: Folds;
}

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

export async function loadStored(): Promise<Stored> {
  const [apiUrl, session, theme, folds] = await Promise.all([read(KEY.apiUrl), read(KEY.session), read(KEY.theme), read(KEY.folds)]);
  let parsed: Session | null = null;
  try {
    const s = session ? (JSON.parse(session) as Session) : null;
    if (s && typeof s.user?.id === 'string' && typeof s.user.email === 'string') parsed = s;
  } catch {
    parsed = null;
  }
  return { apiUrl, session: parsed, theme: isThemeChoice(theme) ? theme : 'system', folds: parseFolds(folds) };
}

export const saveApiUrl = (url: string) => SecureStore.setItemAsync(KEY.apiUrl, url);
export const saveTheme = (t: ThemeChoice) => SecureStore.setItemAsync(KEY.theme, t);

let foldsSaved: Promise<void> = Promise.resolve();

/**
 * Never fails: if the phone cannot store it, the choice lasts until the app
 * closes. Saves run one after another, so two quick taps keep the last one.
 */
export function saveFolds(f: Folds): Promise<void> {
  foldsSaved = foldsSaved.then(async () => {
    try {
      await SecureStore.setItemAsync(KEY.folds, foldsText(f));
    } catch {
      /* kept in memory only */
    }
  });
  return foldsSaved;
}
export const saveSession = (s: Session | null) => (s ? SecureStore.setItemAsync(KEY.session, JSON.stringify(s)) : SecureStore.deleteItemAsync(KEY.session));
