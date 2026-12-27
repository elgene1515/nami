// When a sync runs (03-sync.md, section 2): app start, back to the foreground,
// connection back (NetInfo), 3 seconds after the last save, every 60 seconds
// while the app is open, and after a failure when the back-off wait is over.
// The Sync button and pull-to-refresh call engine.sync({ force: true }) directly.
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import type { SyncEngine } from '../sync/engine';

export interface Scheduler {
  /** A local save: sync 3 seconds after the last one, so a burst of edits goes in one batch. */
  saved(): void;
  stop(): void;
}

// No internet check: the API is on the PC in the same Wi-Fi, often without
// internet, and the app should not ping outside hosts. Only "connected" counts;
// a failed request is the real signal anyway.
NetInfo.configure({ reachabilityShouldRun: () => false, shouldFetchWiFiSSID: false });

export function startScheduler(engine: SyncEngine): Scheduler {
  let online = true;
  let active = AppState.currentState === 'active';
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const kick = (force = false) => {
    if (!online && !force) return;
    void engine.sync({ force });
  };

  const offRetry = engine.subscribe((s) => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (s.retryAt !== null) {
      const wait = Math.max(0, s.retryAt - (globalThis.performance?.now?.() ?? Date.now()));
      retryTimer = setTimeout(() => kick(), wait + 100);
    }
  });
  const appState = AppState.addEventListener('change', (state) => {
    const wasActive = active;
    active = state === 'active';
    if (active && !wasActive) kick();
  });
  const net = NetInfo.addEventListener((state) => {
    const wasOnline = online;
    online = state.isConnected !== false;
    if (online && !wasOnline) kick(true);
  });
  const every = setInterval(() => {
    if (active) kick();
  }, 60_000);
  kick();

  return {
    saved() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => kick(), 3_000);
    },
    stop() {
      if (saveTimer) clearTimeout(saveTimer);
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(every);
      appState.remove();
      net();
      offRetry();
    },
  };
}
