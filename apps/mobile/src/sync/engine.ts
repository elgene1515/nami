// The full sync (03-sync.md, section 2): push until nothing sendable is left,
// then pull until the server says there is no more. One sync at a time; a
// request during a sync makes it run once more at the end. Errors follow
// section 13. No React Native import: the scheduler (src/state/scheduler.ts)
// decides when to call sync().
import {
  DEFAULT_PULL_LIMIT,
  SCHEMA_VERSION,
  newId,
  type PullQuery,
  type PullResponse,
  type PushRequest,
  type PushResponse,
} from '@nami/shared';
import { clearState, deviceId, getState, pullCursor, setState } from '../db/state';
import type { Db } from '../db/types';
import { openConflicts, outboxCount } from '../repo/status';
import { ApiError } from './api';
import { applyPullPage } from './pull';
import { applyPushResults, buildBatch, freezeBatch } from './push';
import { downloadFresh, uploadEverything } from './reset';

export interface SyncApi {
  push(req: PushRequest): Promise<PushResponse>;
  pull(q: PullQuery): Promise<PullResponse>;
}

export type ProblemKind =
  | 'offline'
  | 'error'
  | 'signed_out'
  | 'dataset_changed'
  | 'resync_required'
  | 'upgrade_required'
  | 'server_too_old';

export interface SyncStatus {
  running: boolean;
  problem: { kind: ProblemKind; message: string } | null;
  lastOkAt: string | null;
  /** When the next automatic try is due (elapsed clock, ms); null when none is waiting. */
  retryAt: number | null;
  pending: number;
  conflicts: number;
  /** Server clock minus phone clock, from the last answer. */
  clockOffsetMs: number | null;
}

/** Retry waits after a failure: 5 s, 15 s, 1 min, 5 min, then every 15 min (section 13). */
export const BACKOFF_MS = [5_000, 15_000, 60_000, 300_000, 900_000] as const;
/** The phone clock is more than this far from the server's: show a soft warning. */
export const CLOCK_WARNING_MS = 60 * 60 * 1000;

export interface EngineOptions {
  db: Db;
  api: SyncApi;
  platform: 'android' | 'ios';
  now?: () => Date;
  /** A clock that only moves forward (performance.now); back-off waits use it, so a wrong phone clock does not matter. */
  elapsed?: () => number;
  random?: () => number;
  pullLimit?: number;
  onSignedOut?: () => void;
  /** Called with the wait before the next automatic try after a failure. */
  onRetry?: (delayMs: number) => void;
}

const BLOCKING: ReadonlySet<string> = new Set(['dataset_changed', 'resync_required']);

/** Thrown inside a run after stop(): the run ends quietly, nothing more is written. */
class Stopped extends Error {}

export class SyncEngine {
  private current: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private failures = 0;
  private halted: ProblemKind | null = null;
  private readonly listeners = new Set<(s: SyncStatus) => void>();
  status: SyncStatus;

  constructor(private readonly o: EngineOptions) {
    const offset = getState(o.db, 'server_clock_offset_ms');
    this.status = {
      running: false,
      problem: null,
      lastOkAt: getState(o.db, 'last_sync_ok_at'),
      retryAt: null,
      pending: 0,
      conflicts: 0,
      clockOffsetMs: offset === null ? null : Number(offset),
    };
    this.status = this.withCounts(this.status);
    const blocked = getState(o.db, 'blocked');
    if (blocked && BLOCKING.has(blocked)) this.status.problem = problemFor(blocked as ProblemKind);
  }

  private get db(): Db {
    return this.o.db;
  }
  private now(): string {
    return (this.o.now?.() ?? new Date()).toISOString();
  }
  private elapsed(): number {
    return this.o.elapsed?.() ?? globalThis.performance?.now?.() ?? Date.now();
  }

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private withCounts(s: SyncStatus): SyncStatus {
    return { ...s, pending: outboxCount(this.db), conflicts: openConflicts(this.db).length };
  }

  private emit(patch: Partial<SyncStatus> = {}): void {
    this.status = this.withCounts({ ...this.status, ...patch });
    for (const fn of this.listeners) fn(this.status);
  }

  /** After a local save or a resolved conflict: refresh the counts shown on screen. */
  refresh(): void {
    if (!this.stopped) this.emit();
  }

  /**
   * Ends this engine for good (sign-out, another user, a new address). No new
   * sync starts; a running one makes no further request; an answer that comes
   * back after this is dropped (a push is replayed by the next session from its
   * frozen body, a pull page is asked for again). Screens get no more updates.
   */
  stop(): void {
    this.stopped = true;
    this.listeners.clear();
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /** Sync waits for the user (a dataset choice) or for an update; a forced sync tries again except for the dataset choice. */
  get blockedOn(): ProblemKind | null {
    const blocked = getState(this.db, 'blocked');
    if (blocked && BLOCKING.has(blocked)) return blocked as ProblemKind;
    return this.halted;
  }

  /**
   * A full sync. `force` (the Sync button, pull-to-refresh) skips any back-off
   * wait. Returns when this sync (and any re-run it owes) is finished.
   */
  sync(opts: { force?: boolean } = {}): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.current) {
      this.again = true;
      return this.current;
    }
    // dataset_changed waits for the user's choice, even for the Sync button. After
    // resync_required the Sync button tries again: it sends what the user resolved
    // and downloads fresh on its own once nothing unsynced is left.
    const blocked = getState(this.db, 'blocked');
    if (blocked && BLOCKING.has(blocked) && !(opts.force && blocked === 'resync_required')) {
      this.emit({ problem: problemFor(blocked as ProblemKind) });
      return Promise.resolve();
    }
    if (!opts.force) {
      if (this.halted) return Promise.resolve();
      if (this.status.retryAt !== null && this.elapsed() < this.status.retryAt) return Promise.resolve();
    }
    this.current = this.run().finally(() => {
      this.current = null;
    });
    return this.current;
  }

  private async run(): Promise<void> {
    this.halted = null;
    this.emit({ running: true });
    try {
      do {
        this.again = false;
        await this.pushAll();
        await this.pullAll();
      } while (this.again && !this.stopped);
      this.failures = 0;
      this.emit({ running: false, problem: null, retryAt: null, lastOkAt: getState(this.db, 'last_sync_ok_at') });
    } catch (e) {
      this.fail(e);
    }
  }

  private fail(e: unknown): void {
    if (this.stopped || e instanceof Stopped) return; // ended on purpose: no problem to show, nobody to sign out
    const err = e instanceof ApiError ? e : new ApiError(-1, 'local', e instanceof Error ? e.message : String(e));
    if (err.status === 401) {
      this.halted = 'signed_out';
      this.emit({ running: false, problem: problemFor('signed_out'), retryAt: null });
      this.o.onSignedOut?.();
      return;
    }
    if (BLOCKING.has(err.code)) {
      setState(this.db, 'blocked', err.code);
      this.emit({ running: false, problem: problemFor(err.code as ProblemKind), retryAt: null });
      return;
    }
    if (err.code === 'upgrade_required' || err.code === 'server_too_old') {
      this.halted = err.code;
      this.emit({ running: false, problem: problemFor(err.code), retryAt: null });
      return;
    }
    // No answer, a timeout, 5xx, or a bug (400/413, a local error): keep everything, try again later.
    const step = BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)]!;
    const delay = Math.round(step * (0.9 + 0.2 * (this.o.random?.() ?? Math.random())));
    this.failures++;
    const kind: ProblemKind = err.status === 0 ? 'offline' : 'error';
    this.emit({
      running: false,
      problem: { kind, message: kind === 'offline' ? err.message : `Sync problem: ${err.message}` },
      retryAt: this.elapsed() + delay,
    });
    this.o.onRetry?.(delay);
  }

  /** Server clock minus phone clock (for the wrong-clock warning). */
  private noteServerTime(serverTime: string): void {
    const t = Date.parse(serverTime);
    if (Number.isNaN(t)) return;
    const offset = t - Date.parse(this.now());
    setState(this.db, 'server_clock_offset_ms', String(offset));
    this.status = { ...this.status, clockOffsetMs: offset };
  }

  private adoptDataset(id: string): void {
    if (!getState(this.db, 'dataset_id')) setState(this.db, 'dataset_id', id);
  }

  /**
   * Every request goes through here. A 403 "device belongs to another user":
   * make a new device ID and try once more (section 13). After stop(), no
   * request starts and an answer that comes back is dropped.
   */
  private async withDevice<T>(call: (device: string) => Promise<T>): Promise<T> {
    const once = async (): Promise<T> => {
      if (this.stopped) throw new Stopped();
      try {
        const res = await call(deviceId(this.db));
        if (this.stopped) throw new Stopped();
        return res;
      } catch (e) {
        if (this.stopped) throw new Stopped();
        throw e;
      }
    };
    try {
      return await once();
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'forbidden_device') throw e;
      setState(this.db, 'device_id', newId());
      return once();
    }
  }

  private async pushAll(): Promise<void> {
    const deferred = new Set<string>();
    for (;;) {
      const batch = buildBatch(this.db, deferred);
      if (batch.length === 0) return;
      const bodies = freezeBatch(this.db, batch, this.now());
      if (bodies.length === 0) continue;
      const res = await this.withDevice((device) =>
        this.o.api.push({
          device_id: device,
          platform: this.o.platform,
          dataset_id: getState(this.db, 'dataset_id'),
          schema_version: SCHEMA_VERSION,
          mutations: bodies,
        }),
      );
      this.adoptDataset(res.dataset_id);
      this.noteServerTime(res.server_time);
      const applied = applyPushResults(this.db, bodies, res.results, this.now());
      for (const id of applied.deferred) deferred.add(id);
      this.emit();
    }
  }

  private async pullAll(): Promise<void> {
    let resetDone = false;
    for (;;) {
      let page: PullResponse;
      try {
        page = await this.withDevice((device) => {
          const q: PullQuery = {
            cursor: pullCursor(this.db),
            limit: this.o.pullLimit ?? DEFAULT_PULL_LIMIT,
            device_id: device,
            platform: this.o.platform,
            schema_version: SCHEMA_VERSION,
          };
          const dataset = getState(this.db, 'dataset_id');
          if (dataset) q.dataset_id = dataset;
          return this.o.api.pull(q);
        });
      } catch (e) {
        // 409 resync_required: the outbox was pushed first. With nothing unsynced left (no
        // outbox entry, no open sync issue holding the user's changes), download fresh on its
        // own; otherwise sync waits and the user chooses (Settings).
        if (
          e instanceof ApiError &&
          e.code === 'resync_required' &&
          !resetDone &&
          outboxCount(this.db) === 0 &&
          openConflicts(this.db).length === 0
        ) {
          resetDone = true;
          downloadFresh(this.db, getState(this.db, 'user_id'), this.now());
          // The status follows the database: no full pull of the new data yet (Home waits for one
          // before it forgets any donut switch, so a sync that fails halfway never makes it forget).
          this.emit({ lastOkAt: null });
          continue;
        }
        throw e;
      }
      applyPullPage(this.db, page);
      this.noteServerTime(page.server_time);
      if (!page.has_more) {
        setState(this.db, 'last_sync_ok_at', this.now());
        return;
      }
    }
  }

  /** dataset_changed, choice 1: send every local row to the (fresh, empty) server. */
  async uploadThisPhone(): Promise<void> {
    if (this.current) await this.current;
    if (this.stopped) return;
    uploadEverything(this.db, this.now());
    this.reset();
    return this.sync({ force: true });
  }

  /** dataset_changed or resync_required: wipe local data and pull everything again. */
  async downloadFresh(): Promise<void> {
    if (this.current) await this.current;
    if (this.stopped) return;
    downloadFresh(this.db, getState(this.db, 'user_id'), this.now());
    this.reset();
    return this.sync({ force: true });
  }

  private reset(): void {
    clearState(this.db, 'blocked');
    this.failures = 0;
    this.halted = null;
    this.emit({ problem: null, retryAt: null, lastOkAt: null });
  }
}

export function problemFor(kind: ProblemKind): { kind: ProblemKind; message: string } {
  switch (kind) {
    case 'signed_out':
      return { kind, message: 'Please sign in again. Your changes stay on this phone.' };
    case 'dataset_changed':
      return { kind, message: 'The server database was reset or replaced. Choose what to do with this phone\'s data.' };
    case 'resync_required':
      return { kind, message: 'The server needs this phone to download everything again.' };
    case 'upgrade_required':
      return { kind, message: 'This app version is too old for the server. Please update the app. Saving offline keeps working.' };
    case 'server_too_old':
      return { kind, message: 'The server needs an update. Saving offline keeps working.' };
    case 'offline':
      return { kind, message: 'Offline. Changes are saved on this phone and sync later.' };
    case 'error':
      return { kind, message: 'Sync problem. Your data stays on this phone.' };
  }
}
