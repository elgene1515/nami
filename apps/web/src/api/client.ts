// Typed client for the Nami API. Lists come from /api/*; every change goes
// through POST /sync/push, like the phone (01-structure.md, "Same rules anyway").
import {
  SCHEMA_VERSION,
  type CodeSent,
  type ProfileValues,
  type RegisterValues,
  type ResetDone,
  type SignedIn,
  type ErrorBody,
  type MutationBody,
  type PushResponse,
  type PushResult,
  type FlowRow,
} from '@nami/shared';
import type { Session, SessionStore } from './session';
import type {
  Category,
  Health,
  Loan,
  LoanEntry,
  SpendingLimit,
  Stash,
  StashMovement,
  Transaction,
  TransactionFilter,
  User,
  Wallet,
} from './types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Why the app signed the user out. */
export type SignOutReason = 'expired' | 'dataset_changed';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

export interface ApiOptions {
  baseUrl: string;
  session: SessionStore;
  fetch?: FetchLike;
  /** Called after the session was cleared because of a 401 or a changed dataset, or when there is no session. */
  onSignedOut?: (reason: SignOutReason) => void;
  /** Milliseconds before a request gives up (default 25 s; garp-stage2-web S3). */
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 25_000;

export class NamiApi {
  private readonly baseUrl: string;
  private readonly doFetch: FetchLike;

  constructor(private readonly opts: ApiOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.doFetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  get session(): Session | null {
    return this.opts.session.load();
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      const s = this.session;
      if (!s) throw this.noSession();
      headers.Authorization = `Bearer ${s.token}`;
    }
    // A hung API must not keep a form busy for ever: give up after timeoutMs.
    const controller = new AbortController();
    const timeoutMs = this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await this.doFetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      text = await res.text();
    } catch {
      if (controller.signal.aborted) {
        throw new ApiRequestError(0, 'timeout', `NAMI did not answer within ${Math.round(timeoutMs / 1000)} seconds. Please try again.`);
      }
      throw new ApiRequestError(0, 'network', "Can't reach NAMI right now. Check your connection and try again.");
    } finally {
      clearTimeout(timer);
    }
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (res.ok) return data as T;

    const err = (data ?? {}) as Partial<ErrorBody>;
    const code = typeof err.error === 'string' ? err.error : `http_${res.status}`;
    const message = typeof err.message === 'string' ? err.message : `NAMI could not do that (error ${res.status}). Please try again.`;
    if (auth && res.status === 401) {
      this.opts.session.clear();
      this.opts.onSignedOut?.('expired');
    } else if (code === 'dataset_changed') {
      this.opts.session.clear();
      this.opts.onSignedOut?.('dataset_changed');
    }
    if (code === 'upgrade_required') {
      // Stage 5: a page loaded before the API was updated. The page itself is the app here.
      throw new ApiRequestError(res.status, code, 'This page is out of date. Reload the page (Ctrl+F5), then try again.', err.details ?? []);
    }
    throw new ApiRequestError(res.status, code, message, err.details ?? []);
  }

  health(): Promise<Health> {
    return this.request('GET', '/health', undefined, false);
  }

  /**
   * Dev sign-in with a made-up email (tests only: the sign-in page no longer
   * offers it, and the API has it only for tests or this PC with a code).
   */
  async devLogin(email: string, opts: { displayName?: string; code?: string } = {}): Promise<Session> {
    const body: Record<string, unknown> = { email };
    if (opts.displayName) body.display_name = opts.displayName;
    if (opts.code) body.code = opts.code;
    return this.startSession(await this.request<{ access_token: string; user: User }>('POST', '/auth/dev-login', body, false));
  }

  // ---- accounts (stage 4, part B) ----

  /** Signs up; the API emails a code (or writes it to the dev outbox). */
  register(values: RegisterValues): Promise<CodeSent> {
    return this.request('POST', '/auth/register', values, false);
  }

  /** Confirms the email with the code and the password chosen at sign-up. */
  async verifyEmail(email: string, code: string, password: string): Promise<Session> {
    return this.startSession(await this.request<SignedIn>('POST', '/auth/verify', { email, code: code.trim(), password }, false));
  }

  resendCode(email: string): Promise<CodeSent> {
    return this.request('POST', '/auth/resend', { email }, false);
  }

  /** Email or username, with the password or the 6-digit PIN. */
  async login(identifier: string, secret: { password: string } | { pin: string }): Promise<Session> {
    return this.startSession(await this.request<SignedIn>('POST', '/auth/login', { identifier: identifier.trim(), ...secret }, false));
  }

  forgotPassword(email: string): Promise<CodeSent> {
    return this.request('POST', '/auth/forgot', { email }, false);
  }

  /** Sets a new password and signs in. A reset also removes the PIN (pinRemoved: there was one). */
  async resetPassword(email: string, code: string, password: string): Promise<{ session: Session; pinRemoved: boolean }> {
    const done = await this.request<ResetDone>('POST', '/auth/reset', { email, code: code.trim(), password }, false);
    return { session: await this.startSession(done), pinRemoved: done.pin_removed === true };
  }

  /** Saves personal details; the stored user follows (the name in the menu). */
  async updateProfile(values: ProfileValues): Promise<User> {
    return this.keepUser(await this.request<{ user: User }>('POST', '/account/profile', values));
  }

  async setPin(password: string, pin: string): Promise<User> {
    return this.keepUser(await this.request<{ user: User }>('POST', '/account/pin', { password, pin }));
  }

  async removePin(password: string): Promise<User> {
    return this.keepUser(await this.request<{ user: User }>('POST', '/account/pin/remove', { password }));
  }

  private keepUser(r: { user: User }): User {
    this.opts.session.setUser(r.user);
    return r.user;
  }

  /** Stores a sign-in that worked: token, user, and the server's dataset_id. */
  private async startSession(r: { access_token: string; user: User }): Promise<Session> {
    const session: Session = { token: r.access_token, user: r.user, datasetId: null };
    this.opts.session.save(session);
    try {
      const me = await this.me();
      session.datasetId = me.dataset_id;
    } catch (e) {
      // No half sign-in (a token without the server's dataset_id) stays behind.
      this.opts.session.clear();
      throw e;
    }
    this.opts.session.save(session);
    return session;
  }

  me(): Promise<{ user: User; dataset_id: string }> {
    return this.request('GET', '/api/me');
  }

  async wallets(): Promise<Wallet[]> {
    return (await this.request<{ wallets: Wallet[] }>('GET', '/api/wallets')).wallets;
  }

  async categories(kind?: 'expense' | 'income'): Promise<Category[]> {
    const q = kind ? `?kind=${kind}` : '';
    return (await this.request<{ categories: Category[] }>('GET', `/api/categories${q}`)).categories;
  }

  async transactions(filter: TransactionFilter = {}): Promise<Transaction[]> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== '') params.set(k, String(v));
    const qs = params.toString();
    const q = qs ? `?${qs}` : '';
    return (await this.request<{ transactions: Transaction[] }>('GET', `/api/transactions${q}`)).transactions;
  }

  /**
   * Stage 5: every transaction that matches the filter, newest first, read
   * page by page (the API's pages of up to 1000 rows, each starting after the
   * last row of the one before), so totals, search and charts cover every match.
   */
  async allTransactions(filter: Omit<TransactionFilter, 'limit' | 'after'> = {}, page = 1000): Promise<Transaction[]> {
    const out: Transaction[] = [];
    let after: string | undefined;
    for (;;) {
      const rows = await this.transactions({ ...filter, limit: page, after });
      out.push(...rows);
      if (rows.length < page) return out;
      const last = rows[rows.length - 1]!;
      after = `${last.occurred_on}|${last.created_at}|${last.id}`;
    }
  }

  /** Stage 5: the spending limits with their spending in the window of `today` (this device's date). */
  async spendingLimits(today: string): Promise<SpendingLimit[]> {
    return (await this.request<{ limits: SpendingLimit[] }>('GET', `/api/spending-limits?today=${encodeURIComponent(today)}`)).limits;
  }

  async stashes(): Promise<Stash[]> {
    return (await this.request<{ stashes: Stash[] }>('GET', '/api/stashes')).stashes;
  }

  async stashMovements(stashId: string): Promise<StashMovement[]> {
    return (await this.request<{ movements: StashMovement[] }>('GET', `/api/stashes/${encodeURIComponent(stashId)}/movements`))
      .movements;
  }

  /** Stage 4: income and expenses per month and category (transfers left out); stage 5: plus the costs of each month. */
  async summary(range: { from?: string; to?: string } = {}): Promise<FlowRow[]> {
    const params = new URLSearchParams();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    const qs = params.toString();
    return (await this.request<{ rows: FlowRow[] }>('GET', `/api/summary${qs ? `?${qs}` : ''}`)).rows;
  }

  async loans(): Promise<Loan[]> {
    return (await this.request<{ loans: Loan[] }>('GET', '/api/loans')).loans;
  }

  async loanEntries(loanId: string): Promise<LoanEntry[]> {
    return (await this.request<{ entries: LoanEntry[] }>('GET', `/api/loans/${encodeURIComponent(loanId)}/entries`)).entries;
  }

  /** Signed out (for example in another tab): tell the app, so it shows the sign-in page. */
  private noSession(): ApiRequestError {
    this.opts.onSignedOut?.('expired');
    return new ApiRequestError(401, 'unauthorized', 'Please sign in.');
  }

  /**
   * Sends changes as this browser (platform "web"). If the server says the
   * device ID belongs to another user, makes a new one and tries once more
   * (03-sync.md, section 13).
   */
  async push(mutations: MutationBody[]): Promise<PushResult[]> {
    const s = this.session;
    if (!s) throw this.noSession();
    const send = (deviceId: string) =>
      this.request<PushResponse>('POST', '/sync/push', {
        device_id: deviceId,
        platform: 'web',
        dataset_id: s.datasetId,
        schema_version: SCHEMA_VERSION,
        mutations,
      });
    let res: PushResponse;
    try {
      res = await send(this.opts.session.deviceId(s.user.id));
    } catch (e) {
      if (!(e instanceof ApiRequestError) || e.code !== 'forbidden_device') throw e;
      res = await send(this.opts.session.renewDeviceId(s.user.id));
    }
    if (!s.datasetId) this.opts.session.setDatasetId(res.dataset_id);
    return res.results;
  }
}
