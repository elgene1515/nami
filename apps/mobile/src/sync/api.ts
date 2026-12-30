// The phone's HTTP client for the Nami API: sign-in, push and pull.
// No React Native import, so the tests run it against the in-memory API.
import type {
  AccountUser,
  CodeSent,
  ErrorBody,
  ProfileValues,
  PullQuery,
  PullResponse,
  PushRequest,
  PushResponse,
  RegisterValues,
  ResetDone,
  SignedIn,
} from '@nami/shared';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface Health {
  ok: boolean;
  dataset_id: string;
  schema_version: number;
  min_schema_version: number;
  /** true only when the dev sign-in is on for the API's own PC (the app does not use it) */
  dev_login_code_required?: boolean;
}

/**
 * The signed-in user (stage 4 part B: personal details, has_pin). A session
 * saved by an older version of the app has only the first three.
 */
export type User = Pick<AccountUser, 'id' | 'email' | 'display_name'> & Partial<Omit<AccountUser, 'id' | 'email' | 'display_name'>>;

/** status 0 = no answer (network error or timeout). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** the API's "field: message" lines for a 400 (stage 4 part B: shown at the fields) */
    readonly details: string[] = [],
  ) {
    super(message);
  }
}

/** 03-sync.md, section 4, step 4. */
export const PUSH_TIMEOUT_MS = 20_000;
export const DEFAULT_TIMEOUT_MS = 25_000;

/** "http://192.168.1.20:8787/" -> "http://192.168.1.20:8787"; null when it is not an http(s) address. */
export function normalizeApiUrl(input: string): string | null {
  const s = input.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/?#]+$/i.test(s)) return null;
  try {
    const u = new URL(s);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

export interface ApiOptions {
  baseUrl: string;
  /** The current access token, or null when signed out. */
  token?: () => string | null;
  fetch?: FetchLike;
}

export class PhoneApi {
  readonly baseUrl: string;
  private readonly doFetch: FetchLike;

  constructor(private readonly opts: ApiOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.doFetch = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth) {
      const token = this.opts.token?.() ?? null;
      if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in.');
      headers.Authorization = `Bearer ${token}`;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await this.doFetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // Type-only: Node's and React Native's AbortSignal types clash.
        signal: controller.signal as RequestInit['signal'],
      });
      text = await res.text();
    } catch {
      if (controller.signal.aborted) {
        throw new ApiError(0, 'timeout', `NAMI did not answer within ${Math.round(timeoutMs / 1000)} seconds. Please try again.`);
      }
      throw new ApiError(0, 'network', "Can't reach NAMI right now. Check your connection and the server address.");
    } finally {
      clearTimeout(timer);
    }
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (res.ok) {
      if (data === null || typeof data !== 'object') throw new ApiError(res.status, 'bad_answer', 'NAMI sent an answer this app cannot read. Please try again.');
      return data as T;
    }
    const err = (data ?? {}) as Partial<ErrorBody>;
    const code = typeof err.error === 'string' ? err.error : `http_${res.status}`;
    const message = typeof err.message === 'string' ? err.message : `NAMI could not do that (error ${res.status}). Please try again.`;
    const details = Array.isArray(err.details) ? err.details.filter((d): d is string => typeof d === 'string') : [];
    throw new ApiError(res.status, code, message, details);
  }

  health(): Promise<Health> {
    return this.request('GET', '/health', undefined, false, 10_000);
  }

  /** Dev sign-in with a made-up email: tests only (the sign-in screen no longer offers it). */
  devLogin(email: string, code?: string): Promise<{ access_token: string; user: User }> {
    const body: Record<string, unknown> = { email };
    if (code) body.code = code;
    return this.request('POST', '/auth/dev-login', body, false);
  }

  // ---- accounts (stage 4, part B) ----

  register(values: RegisterValues): Promise<CodeSent> {
    return this.request('POST', '/auth/register', values, false);
  }

  /** Confirms the email with the code and the password chosen at sign-up. */
  verifyEmail(email: string, code: string, password: string): Promise<SignedIn> {
    return this.request('POST', '/auth/verify', { email: email.trim(), code: code.trim(), password }, false);
  }

  resendCode(email: string): Promise<CodeSent> {
    return this.request('POST', '/auth/resend', { email: email.trim() }, false);
  }

  /** Email or username, with the password or the 6-digit PIN. */
  login(identifier: string, secret: { password: string } | { pin: string }): Promise<SignedIn> {
    return this.request('POST', '/auth/login', { identifier: identifier.trim(), ...secret }, false);
  }

  forgotPassword(email: string): Promise<CodeSent> {
    return this.request('POST', '/auth/forgot', { email: email.trim() }, false);
  }

  /** Sets a new password and signs in; it also removes the PIN (pin_removed: there was one). */
  resetPassword(email: string, code: string, password: string): Promise<ResetDone> {
    return this.request('POST', '/auth/reset', { email: email.trim(), code: code.trim(), password }, false);
  }

  updateProfile(values: ProfileValues): Promise<{ user: User }> {
    return this.request('POST', '/account/profile', values);
  }

  setPin(password: string, pin: string): Promise<{ user: User }> {
    return this.request('POST', '/account/pin', { password, pin });
  }

  removePin(password: string): Promise<{ user: User }> {
    return this.request('POST', '/account/pin/remove', { password });
  }

  me(): Promise<{ user: User; dataset_id: string }> {
    return this.request('GET', '/api/me');
  }

  push(req: PushRequest): Promise<PushResponse> {
    return this.request('POST', '/sync/push', req, true, PUSH_TIMEOUT_MS);
  }

  pull(q: PullQuery): Promise<PullResponse> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null) params.set(k, String(v));
    return this.request('GET', `/sync/pull?${params.toString()}`);
  }
}
