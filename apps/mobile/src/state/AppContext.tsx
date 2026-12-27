// The app's state: settings, session, this user's database and sync engine.
// Screens read data with useData() and call saved() after every local save.
import { nowIso } from '@nami/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { openUserDb } from '../db/open';
import { setState } from '../db/state';
import type { Db } from '../db/types';
import { seedDefaultCategories } from '../repo/actions';
import { ApiError, PhoneApi, normalizeApiUrl, type User } from '../sync/api';
import type { SyncEngine, SyncStatus } from '../sync/engine';
import type { ThemeChoice } from '../ui/theme';
import { startScheduler, type Scheduler } from './scheduler';
import { PhoneSession } from './session';
import { withFold, type Folds } from '@nami/shared';
import { loadStored, saveApiUrl, saveFolds, saveSession, saveTheme, type Session } from './settings';

interface Phone {
  db: Db;
  engine: SyncEngine;
  userId: string;
}

interface AppValue {
  ready: boolean;
  apiUrl: string | null;
  session: Session | null;
  phone: Phone | null;
  status: SyncStatus | null;
  /** Goes up after every local save and every sync step: screens read their data again. */
  version: number;
  theme: ThemeChoice;
  notice: string | null;
  setTheme(t: ThemeChoice): void;
  /** Sections folded away on this phone (stage 4 polish), and the change. */
  folds: Folds;
  setFold(id: string, folded: boolean): void;
  /** Checks the address (GET /health) and gives it back cleaned up. */
  checkApi(url: string): Promise<{ url: string }>;
  /**
   * Stage 4 part B: the API at this address, without a token, for signing
   * up, confirming, signing in and resetting (the sign-in screen runs those).
   */
  authApi(url: string): Promise<{ url: string; api: PhoneApi }>;
  /** A sign-in worked (password, PIN, code or reset): keep it and open this user's data. */
  begin(url: string, signed: { access_token: string; user: User }): Promise<void>;
  /**
   * A call that changes the signed-in user (details, PIN), with the token;
   * the stored user follows. A 401 ends the sign-in (the data stays).
   */
  account(call: (api: PhoneApi) => Promise<{ user: User }>): Promise<User>;
  signOut(): Promise<void>;
  changeApiUrl(url: string): Promise<void>;
  saved(message?: string): void;
  notify(message: string): void;
  syncNow(): Promise<void>;
}

const AppContext = createContext<AppValue | null>(null);

async function checkApi(input: string): Promise<{ url: string }> {
  const url = normalizeApiUrl(input);
  if (!url) throw new Error('Enter the address like http://192.168.1.20:8787');
  const health = await new PhoneApi({ baseUrl: url }).health();
  if (!health.ok) throw new Error('Something answered at this address, but it is not NAMI.');
  return { url };
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [apiUrl, setApiUrl] = useState<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [phone, setPhone] = useState<Phone | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [version, setVersion] = useState(0);
  const [theme, setThemeState] = useState<ThemeChoice>('system');
  const [folds, setFolds] = useState<Folds>({});
  const [notice, setNotice] = useState<string | null>(null);
  /** The running session (its own token and sync engine); stopped for good on sign-out, a new user or a new address. */
  const current = useRef<PhoneSession | null>(null);
  /** Goes up on every stop, so a start still opening its database gives up when a newer start or a sign-out came in between. */
  const generation = useRef(0);
  const scheduler = useRef<Scheduler | null>(null);
  /** Stops the old engine's updates from reaching the screens after a restart or sign-out. */
  const unsubscribe = useRef<(() => void) | null>(null);
  /** One open database per user for the life of the app (opened once, reused after a new sign-in). */
  const databases = useRef(new Map<string, Db>());
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 4000);
  }, []);

  const stopPhone = useCallback(() => {
    generation.current++;
    current.current?.stop();
    current.current = null;
    scheduler.current?.stop();
    scheduler.current = null;
    unsubscribe.current?.();
    unsubscribe.current = null;
    setPhone(null);
    setStatus(null);
  }, []);

  /** The server said the sign-in expired: keep the data and the user, ask for a new sign-in. */
  const expired = useCallback(
    (s: Session) => {
      const next = { ...s, token: null };
      setSession(next);
      void saveSession(next);
      stopPhone();
    },
    [stopPhone],
  );

  const startPhone = useCallback(
    async (url: string, s: Session) => {
      stopPhone();
      const gen = generation.current;
      let db = databases.current.get(s.user.id);
      if (!db) {
        db = await openUserDb(s.user.id);
        databases.current.set(s.user.id, db);
      }
      if (gen !== generation.current) return; // signed out (or started again) while the database opened
      setState(db, 'user_id', s.user.id);
      seedDefaultCategories(db, s.user.id, nowIso());
      const session = new PhoneSession({
        db,
        baseUrl: url,
        token: s.token,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        onExpired: () => expired(s),
      });
      current.current = session;
      const engine = session.engine;
      unsubscribe.current = engine.subscribe((st) => {
        setStatus(st);
        setVersion((v) => v + 1);
      });
      setStatus(engine.status);
      setPhone({ db, engine, userId: s.user.id });
      scheduler.current = startScheduler(engine);
    },
    [expired, stopPhone],
  );

  useEffect(() => {
    let alive = true;
    void (async () => {
      const stored = await loadStored();
      if (!alive) return;
      setApiUrl(stored.apiUrl);
      setSession(stored.session);
      setThemeState(stored.theme);
      setFolds(stored.folds);
      if (stored.apiUrl && stored.session?.token) {
        try {
          await startPhone(stored.apiUrl, stored.session);
        } catch (e) {
          setNotice(`Could not open this phone's data: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setReady(true);
    })();
    return () => {
      alive = false;
      generation.current++; // a start still opening its database gives up
      scheduler.current?.stop();
      current.current?.stop();
    };
  }, [startPhone]);

  const value = useMemo<AppValue>(
    () => ({
      ready,
      apiUrl,
      session,
      phone,
      status,
      version,
      theme,
      notice,
      setTheme(t) {
        setThemeState(t);
        void saveTheme(t);
      },
      folds,
      setFold(id, folded) {
        const next = withFold(folds, id, folded);
        if (next === folds) return;
        setFolds(next);
        void saveFolds(next);
      },
      checkApi,
      async authApi(input) {
        const { url } = await checkApi(input);
        return { url, api: new PhoneApi({ baseUrl: url }) };
      },
      async begin(url, signed) {
        // The same user id as before (also after signing up with the email a
        // dev sign-in used) opens the same database: the data and any unsynced
        // changes are still there.
        const s: Session = { token: signed.access_token, user: signed.user };
        await saveApiUrl(url);
        await saveSession(s);
        setApiUrl(url);
        setSession(s);
        await startPhone(url, s);
      },
      async account(call) {
        if (!apiUrl || !session?.token) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
        const token = session.token;
        // A sign-out, a new sign-in or a new address while the call runs bumps
        // the generation: then the answer must not bring this session back.
        const started = generation.current;
        let result: { user: User };
        try {
          result = await call(new PhoneApi({ baseUrl: apiUrl, token: () => token }));
        } catch (e) {
          if (e instanceof ApiError && e.status === 401 && generation.current === started) expired(session);
          throw e;
        }
        if (generation.current !== started) return result.user;
        const next: Session = { ...session, user: result.user };
        setSession(next);
        await saveSession(next);
        return result.user;
      },
      async signOut() {
        stopPhone();
        setSession(null);
        await saveSession(null);
      },
      async changeApiUrl(input) {
        // A Nami API must answer there first (Garp's review, N1).
        const { url } = await checkApi(input);
        if (url === apiUrl) return;
        await saveApiUrl(url);
        setApiUrl(url);
        if (session?.token) {
          // A new address: the sign-in is not sent there; the user signs in on it (the data stays).
          stopPhone();
          const next = { ...session, token: null };
          setSession(next);
          await saveSession(next);
        }
      },
      saved(message) {
        setVersion((v) => v + 1);
        phone?.engine.refresh();
        scheduler.current?.saved();
        if (message) notify(message);
      },
      notify,
      async syncNow() {
        await phone?.engine.sync({ force: true });
      },
    }),
    [ready, apiUrl, session, phone, status, version, theme, folds, notice, startPhone, stopPhone, notify, expired],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppValue {
  const v = useContext(AppContext);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

/** The signed-in phone (screens behind the sign-in only). */
export function usePhone(): Phone & { now: () => string } {
  const { phone } = useApp();
  if (!phone) throw new Error('Not signed in');
  return { ...phone, now: nowIso };
}

/** Reads data from this phone's database again whenever something changed (a save, a sync step) or a dep changes. */
export function useData<T>(read: (db: Db) => T, deps: readonly unknown[] = []): T {
  const { phone, version } = useApp();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => read(phone!.db), [phone, version, ...deps]);
}
