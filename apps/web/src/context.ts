// App-wide state for the screens: the API, the signed-in user, the conflict
// list, and a version number that makes every list reload after a save.
import type { MutationBody } from '@nami/shared';
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ApiRequestError, type NamiApi } from './api/client';
import type { User } from './api/types';
import type { ConflictStore, WebConflict } from './lib/conflicts';
import { RetryGuard, UNCLEAR_SAVE, CHANGED_AFTER_UNCLEAR, isUnclear } from './lib/retry';
import { save } from './lib/save';

export interface AppState {
  api: NamiApi;
  user: User;
  conflicts: ConflictStore;
  /** goes up after every save; lists reload when it changes */
  version: number;
  refresh(): void;
  /** shows a short message at the top of the screen; `syncLink` adds "Open Sync issues" (only for a sync issue) */
  notify(message: string, opts?: { syncLink?: boolean }): void;
  /** the user's details changed (Settings): the menu shows the new name */
  setUser(user: User): void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp outside AppContext');
  return ctx;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

/** Loads data for a screen; reloads after every save and when `deps` change. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const { version } = useApp();
  // The data remembers which deps it was loaded for. After a save (same deps)
  // the old data stays on screen while it reloads; for other deps (another
  // loan or stash) it is never shown, not even for a moment.
  const key = JSON.stringify(deps);
  const [state, setState] = useState<{ key: string; data?: T; error: string | null; loading: boolean }>({ key, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => (s.key === key ? { ...s, loading: true } : { key, error: null, loading: true }));
    load().then(
      (data) => alive && setState({ key, data, error: null, loading: false }),
      (e: unknown) => alive && setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: errorText(e), loading: false })),
    );
    return () => {
      alive = false;
    };
    // Only the deps (plus version and reload) restart the load; `load` is a new function every render.
  }, [version, tick, key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const current = state.key === key;
  return { data: current ? state.data : undefined, error: current ? state.error : null, loading: !current || state.loading, reload };
}

export function useConflicts(): WebConflict[] {
  const { conflicts } = useApp();
  return useSyncExternalStore(conflicts.subscribe, () => conflicts.list());
}

/**
 * Runs a save for a form and refreshes the lists either way. Applied: calls
 * onDone. Conflict: nothing was saved, the conflict is in Sync issues, the
 * lists now show the server's version; closes the form (onDone) and says so.
 * Rejected or deferred: the form stays open with the reason.
 */
export function useSaver() {
  const { api, conflicts, refresh, notify } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After an unclear failure the same mutations go again (garp-stage2-web S2).
  const guard = useRef(new RetryGuard()).current;

  const run = useCallback(
    async (mutations: MutationBody[], onDone?: () => void): Promise<boolean> => {
      const toSend = guard.next(mutations);
      if (!toSend) {
        setError(CHANGED_AFTER_UNCLEAR);
        return false;
      }
      setBusy(true);
      setError(null);
      try {
        const outcome = await save(api, conflicts, toSend);
        guard.settle(toSend, undefined);
        refresh();
        if (outcome.kind === 'saved') {
          onDone?.();
          return true;
        }
        if (outcome.kind === 'conflict') {
          notify(outcome.message, { syncLink: true });
          onDone?.();
          return false;
        }
        setError(outcome.message);
        return false;
      } catch (e) {
        guard.settle(toSend, e);
        setError(isUnclear(e) ? `${errorText(e)} ${UNCLEAR_SAVE}` : errorText(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [api, conflicts, refresh, notify, guard],
  );

  /** Runs a job that is not a plain save (the loan delete); its returned text is shown as the error. */
  const task = useCallback(
    async (job: () => Promise<string | null>, onDone?: () => void): Promise<void> => {
      setBusy(true);
      setError(null);
      try {
        const problem = await job();
        refresh();
        if (problem) setError(problem);
        else onDone?.();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  return { busy, error, setError, run, task };
}
