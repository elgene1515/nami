import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { NamiApi, type SignOutReason } from './api/client';
import { SessionStore, followSession, isSessionKey, memoryStore, type KeyValueStore, type Session } from './api/session';
import type { User } from './api/types';
import { API_URL } from './config';
import { AppContext, useConflicts, type AppState } from './context';
import { ConflictStore } from './lib/conflicts';
import { moreLinks, TABS } from './lib/menu';
import { parseRoute, type Route } from './lib/route';
import { signOutStep, type SignOutAction } from './lib/signout';
import { SIGN_OUT_WEB_TEXT, SIGN_OUT_WEB_TEXT_NO_PIN } from '@nami/shared';
import { initials } from '@nami/shared/design';
import { Icon } from './charts';
import { AuthScreen } from './screens/Auth';
import { CategoriesScreen } from './screens/Categories';
import { HomeScreen } from './screens/Home';
import { LoanDetailScreen, LoanPersonScreen, LoansScreen } from './screens/Loans';
import { StashDetailScreen, StashesScreen } from './screens/Stashes';
import { SyncIssuesScreen } from './screens/SyncIssues';
import { SettingsScreen } from './screens/Settings';
import { AllTransactionsScreen, TransactionsScreen } from './screens/Transactions';
import { WalletsScreen } from './screens/Wallets';
import { Wordmark } from './logo';
import { ThemeSwitch, useTheme, type ThemeChoice } from './theme';
import { ErrorBoundary, SignOutDialog } from './ui';

function browserStore(): KeyValueStore {
  try {
    const probe = 'nami.probe';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return memoryStore();
  }
}

const storage = browserStore();
const sessions = new SessionStore(storage);

/**
 * Open sync issues belong to one server database. If this user signs in to a
 * reset or replaced database (a new dataset_id), the old ones are dropped.
 */
function forgetConflictsOfOldDataset(s: Session): void {
  const key = `nami.dataset_seen.${s.user.id}`;
  const seen = storage.getItem(key);
  if (seen && s.datasetId && seen !== s.datasetId) new ConflictStore(storage, s.user.id).clear();
  if (s.datasetId) storage.setItem(key, s.datasetId);
}

export function App() {
  const [session, setSession] = useState<Session | null>(() => sessions.load());
  const [notice, setNotice] = useState<string | null>(null);
  const [theme, setTheme] = useTheme(session !== null);
  const shown = useRef(session);
  useEffect(() => {
    shown.current = session;
  }, [session]);

  // Sign-out or sign-in in another tab of this browser (garp-stage2-web S4).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!isSessionKey(e.key)) return;
      const stored = sessions.load();
      const action = followSession(shown.current, stored);
      if (action === 'keep') return;
      if (action === 'signed_out') setNotice('Your sign-in ended in another tab.');
      setSession(stored);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const api = useMemo(
    () =>
      new NamiApi({
        baseUrl: API_URL,
        session: sessions,
        onSignedOut: (reason: SignOutReason) => {
          setSession(null);
          setNotice(
            reason === 'expired'
              ? 'Your sign-in ended. Please sign in again.'
              : 'The server database was reset or replaced. Please sign in again.',
          );
        },
      }),
    [],
  );

  // The details changed in Settings: the menu shows the new name (stable, so the app state is not rebuilt on every render).
  const keepUser = useCallback((user: User) => setSession((s) => (s ? { ...s, user } : s)), []);

  if (!session) {
    return (
      <AuthScreen
        api={api}
        notice={notice}
        onSignedIn={(s) => {
          forgetConflictsOfOldDataset(s);
          setNotice(null);
          setSession(s);
        }}
      />
    );
  }
  return (
    <Shell
      key={session.user.id}
      theme={theme}
      onTheme={setTheme}
      api={api}
      session={session}
      onUser={keepUser}
      onSignOut={() => {
        sessions.clear();
        setSession(null);
      }}
    />
  );
}

interface ThemeProps {
  theme: ThemeChoice;
  onTheme: (c: ThemeChoice) => void;
}

// ---- signed-in shell and routes --------------------------------------------

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

function useRoute(): Route {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash);
  return useMemo(() => parseRoute(hash), [hash]);
}

/** Still in the page and drawn (not display: none), so it can take focus. */
const isShown = (el: HTMLElement | null): el is HTMLElement => el !== null && el.isConnected && el.getClientRects().length > 0;

/** The name the menu shows: the display name, or the email until personal details exist. */
const shownName = (u: Session['user']): string => u.display_name?.trim() || u.email;

function Shell({
  api,
  session,
  onSignOut,
  onUser,
  theme,
  onTheme,
}: ThemeProps & { api: NamiApi; session: Session; onSignOut: () => void; onUser: (u: User) => void }) {
  const [version, setVersion] = useState(0);
  const [flash, setFlash] = useState<{ text: string; syncLink: boolean } | null>(null);
  const [menu, setMenu] = useState(false);
  const [asking, setAsking] = useState(false);
  const conflicts = useMemo(() => new ConflictStore(storage, session.user.id), [session.user.id]);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const notify = useCallback((text: string, opts?: { syncLink?: boolean }) => setFlash({ text, syncLink: opts?.syncLink === true }), []);
  const state: AppState = useMemo(
    () => ({ api, user: session.user, conflicts, version, refresh, notify, setUser: onUser }),
    [api, session.user, conflicts, version, refresh, notify, onUser],
  );
  const route = useRoute();
  const name = shownName(session.user);

  // Sync issues saved or resolved in another tab of this browser.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === conflicts.storageKey) conflicts.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [conflicts]);

  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(null), 8000);
    return () => window.clearTimeout(t);
  }, [flash]);

  // A link in the menu opens a page: close the menu (and an open sign-out question, which belonged to the old page).
  useEffect(() => {
    setMenu(false);
    setAsking(false);
  }, [route]);
  const closeMenu = useCallback(() => setMenu(false), []);

  // Signing out asks first (2026-12-26): the header's, the menu's and Settings' Sign out open "Sign out of NAMI?".
  const menuButton = useRef<HTMLButtonElement>(null);
  /** Where focus goes back to when the question is cancelled (the button that asked, or the menu button). */
  const returnFocus = useRef<HTMLElement | null>(null);
  const signOutAct = (action: SignOutAction) => {
    const next = signOutStep(asking ? 'asking' : 'idle', action);
    setAsking(next.state === 'asking');
    if (next.signOut) onSignOut();
    else if (next.state === 'idle') {
      // Back to the button that asked; if it is gone or hidden by now (another page, a narrower window), the menu button.
      window.setTimeout(() => [returnFocus.current, menuButton.current].find(isShown)?.focus(), 0);
    }
  };
  const askSignOut = (from: HTMLElement | null) => {
    returnFocus.current = from;
    signOutAct('ask');
  };
  /** From the menu: the menu closes first, and focus later goes back to the menu button. */
  const askSignOutFromMenu = () => {
    closeMenu();
    askSignOut(menuButton.current);
  };

  return (
    <AppContext.Provider value={state}>
      <header className="top">
        <button ref={menuButton} className="ghost menu-button" onClick={() => setMenu(true)} aria-label="Open the menu" aria-expanded={menu}>
          <Icon name="menu" size={22} />
        </button>
        {/* The full N<logo>MI (2026-12-26), read as "NAMI"; still the link to Home. */}
        <a className="brand" href="#/home">
          <Wordmark />
        </a>
        <SyncBadge />
        <span className="grow" />
        <div className="header-actions">
          <span className="avatar" aria-hidden="true">
            {initials(name)}
          </span>
          <span className="muted small user">{name}</span>
          <ThemeSwitch choice={theme} onChange={onTheme} />
          <a className={`header-link ${route.name === 'settings' ? 'on' : ''}`} href="#/settings">
            <Icon name="settings" size={18} /> Settings
          </a>
          <button className="ghost small" onClick={(e) => askSignOut(e.currentTarget)}>
            Sign out
          </button>
        </div>
      </header>
      <nav className="tabs" aria-label="Pages">
        {TABS.map((t) => (
          <a key={t.href} href={t.href} className={t.match.includes(route.name) ? 'on' : ''} aria-current={t.match.includes(route.name) ? 'page' : undefined}>
            <Icon name={t.icon} size={18} />
            {t.label}
          </a>
        ))}
      </nav>
      {menu ? (
        <Drawer name={name} email={session.user.email} route={route} theme={theme} onTheme={onTheme} onClose={closeMenu} onSignOut={askSignOutFromMenu} />
      ) : null}
      {flash ? (
        <div className="flash" role="status" onClick={() => setFlash(null)}>
          {flash.text} {flash.syncLink ? <a href="#/sync">Open Sync issues</a> : null}
        </div>
      ) : null}
      <main className={`content ${route.name === 'home' ? 'wide' : ''}`}>
        <ErrorBoundary key={`${route.name}/${route.direction ?? ''}/${route.id ?? ''}?${route.params.toString()}`}>
          {route.name === 'home' ? <HomeScreen /> : null}
          {route.name === 'wallets' ? <WalletsScreen /> : null}
          {route.name === 'transactions' ? <TransactionsScreen key={route.params.toString()} params={route.params} /> : null}
          {route.name === 'transactionsAll' ? <AllTransactionsScreen key={route.params.toString()} params={route.params} /> : null}
          {route.name === 'categories' ? <CategoriesScreen /> : null}
          {route.name === 'stashes' ? <StashesScreen /> : null}
          {route.name === 'stash' && route.id ? <StashDetailScreen key={route.id} id={route.id} /> : null}
          {route.name === 'loans' ? <LoansScreen /> : null}
          {route.name === 'loan' && route.id ? <LoanDetailScreen key={route.id} id={route.id} /> : null}
          {route.name === 'loanPerson' && route.id && route.direction ? (
            <LoanPersonScreen key={`${route.direction}/${route.id}`} direction={route.direction} name={route.id} />
          ) : null}
          {route.name === 'sync' ? <SyncIssuesScreen /> : null}
          {route.name === 'settings' ? <SettingsScreen theme={theme} onTheme={onTheme} onSignOut={askSignOut} /> : null}
        </ErrorBoundary>
      </main>
      {asking ? (
        <SignOutDialog
          text={session.user.has_pin && !session.user.pin_locked ? SIGN_OUT_WEB_TEXT : SIGN_OUT_WEB_TEXT_NO_PIN}
          onConfirm={() => signOutAct('confirm')}
          onCancel={(how) => signOutAct(how)}
        />
      ) : null}
    </AppContext.Provider>
  );
}

/**
 * The menu on small screens (below 640px): who is signed in, every page,
 * the theme, Settings and Sign out. Escape or a tap outside closes it.
 */
function Drawer({
  name,
  email,
  route,
  theme,
  onTheme,
  onClose,
  onSignOut,
}: ThemeProps & { name: string; email: string; route: Route; onClose: () => void; onSignOut: () => void }) {
  const n = useConflicts().length;
  const first = useRef<HTMLButtonElement>(null);
  // Focus moves into the menu once, when it opens (not on every redraw).
  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Menu">
        <a className="brand drawer-brand" href="#/home" onClick={onClose}>
          <Wordmark />
        </a>
        <div className="drawer-user">
          <span className="avatar big" aria-hidden="true">
            {initials(name)}
          </span>
          <span className="grow">
            <span className="name">{name}</span>
            {name !== email ? <span className="muted small"> {email}</span> : null}
          </span>
          <button ref={first} className="ghost menu-button" style={{ display: 'inline-grid' }} onClick={onClose} aria-label="Close the menu">
            <Icon name="close" size={22} />
          </button>
        </div>
        {/* Every link closes the menu, also the page already open (garp-stage4 N5: the route does not change then). */}
        <nav aria-label="Pages">
          {/* Final look: Sync issues shows here only while a change needs review (it is always in Settings). */}
          {[...TABS, ...moreLinks(n)].map((t) => (
            <a
              key={t.href}
              href={t.href}
              className={t.match.includes(route.name) ? 'on' : ''}
              aria-current={t.match.includes(route.name) ? 'page' : undefined}
              onClick={onClose}
            >
              <Icon name={t.icon} />
              {t.label}
              {t.href === '#/sync' ? <span className="badge count">{n}</span> : null}
            </a>
          ))}
        </nav>
        <div className="drawer-section">
          <span className="label">Theme</span>
          <ThemeSwitch choice={theme} onChange={onTheme} />
        </div>
        <div className="drawer-section">
          <button className="drawer-item ghost" onClick={onSignOut}>
            <Icon name="logout" />
            Sign out
          </button>
        </div>
      </aside>
    </>
  );
}

function SyncBadge() {
  const n = useConflicts().length;
  if (!n) return null;
  return (
    <a className="sync-badge" href="#/sync">
      {n} {n === 1 ? 'change needs' : 'changes need'} your review
    </a>
  );
}
