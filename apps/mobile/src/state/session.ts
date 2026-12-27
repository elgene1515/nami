// One signed-in session on the phone: its own token, API client and sync
// engine (Garp's stage 3 review, S2). stop() ends it for good: after a
// sign-out, another user's sign-in or a new address, the old engine sends no
// further request (not even one without a token), never sees the next user's
// token, drops an answer that arrives late, and cannot sign anyone out.
// No React Native import, so it runs in the Node tests (test/review-stage3.test.ts, "S2").
import type { Db } from '../db/types';
import { PhoneApi, type FetchLike } from '../sync/api';
import { SyncEngine, type EngineOptions } from '../sync/engine';

export interface SessionOptions {
  db: Db;
  baseUrl: string;
  token: string | null;
  platform: 'android' | 'ios';
  /** The server said the sign-in expired (401) while this session was still running. */
  onExpired: () => void;
  fetch?: FetchLike;
  /** Test clocks and paging for the engine. */
  engine?: Partial<Pick<EngineOptions, 'now' | 'elapsed' | 'random' | 'pullLimit' | 'onRetry'>>;
}

export class PhoneSession {
  private token: string | null;
  private ended = false;
  readonly api: PhoneApi;
  readonly engine: SyncEngine;

  constructor(o: SessionOptions) {
    this.token = o.token;
    this.api = new PhoneApi({ baseUrl: o.baseUrl, token: () => this.token, fetch: o.fetch });
    this.engine = new SyncEngine({
      ...o.engine,
      db: o.db,
      api: this.api,
      platform: o.platform,
      onSignedOut: () => {
        if (!this.ended) o.onExpired();
      },
    });
  }

  get active(): boolean {
    return !this.ended;
  }

  /** Ends the session for good: no token, no further request, no sign-out callback. */
  stop(): void {
    this.ended = true;
    this.token = null;
    this.engine.stop();
  }
}
