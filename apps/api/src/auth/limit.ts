// A small request limit per device for /auth (garp-stage4 N3). Each call
// there can cost a full password hash check (scrypt, 16 MB) or send an email,
// so one device may make only so many in a while. Kept in memory: a restart
// of the API clears it. On top of the per-email limits in accounts.ts.
// Also here: whether a request comes from the PC itself (fromThisPc, RS1).
import type { Context, MiddlewareHandler } from 'hono';
import { ApiError } from '../errors';

export interface RateLimit {
  /** requests per device in one window */
  max: number;
  windowMinutes: number;
}

/** What server.ts uses: enough for a person testing every screen, not for a flood. */
export const AUTH_RATE_LIMIT: RateLimit = { max: 60, windowMinutes: 10 };

/** The socket's own address on the Node server; undefined inside the tests (app.request has no socket). */
function socketAddress(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress;
}

/** On only with TRUST_PROXY=true (server.ts): the host's proxy adds the caller as the LAST X-Forwarded-For entry. */
let trustProxy = false;
export function setTrustProxy(on: boolean): void {
  trustProxy = on;
}

/** The caller's address on the Node server; "local" inside the tests. */
function clientAddress(c: Context): string {
  if (trustProxy) {
    const last = c.req.header('x-forwarded-for')?.split(',').pop()?.trim();
    if (last) return last;
  }
  return socketAddress(c) ?? 'local';
}

/** Loopback: the PC that runs the API (and the phone on the USB cable, through adb reverse). */
const LOOPBACK = /^(127\.\d{1,3}\.\d{1,3}\.\d{1,3}|::1|::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/;
/** The PC's own names for itself, as the request's host. */
const LOOPBACK_HOST = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/;
/** Headers a proxy adds: with one, the caller is somewhere else, whatever the socket says. */
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-real-ip'] as const;

/** The host the request was sent to (the Node server builds the URL from the Host header). */
function requestHost(c: Context): string | undefined {
  try {
    return new URL(c.req.url).hostname;
  } catch {
    return undefined;
  }
}

/**
 * Whether a request comes from the PC that runs the API itself (garp-stage4
 * RS1), where the per-email code window is larger (accounts.ts). All of:
 * - the socket's own address is loopback, which a caller elsewhere cannot
 *   fake (it is not a header); false with no socket (the tests' app.request);
 * - no proxy header says the caller is somewhere else;
 * - the request was sent to a loopback name (localhost, 127.x, [::1]), so a
 *   web page that points its own name at 127.0.0.1 (DNS rebinding) is not it;
 * - an Origin, if there is one, is one of the API's own allowed origins
 *   (`allowedOrigins`, the CORS list: Nami's web app). A browser on the PC is
 *   loopback whatever page it shows, and any website can send a plain POST
 *   to 127.0.0.1 without asking first; but browsers always send Origin on
 *   such a POST and a page cannot change it. The phone app and command-line
 *   tools send none.
 *
 * Every app on a phone that reaches the API through adb reverse is loopback
 * too, and so is anyone else signed in on the PC: they get the PC's window,
 * which still has a limit. If the API ever sits behind a proxy on the same
 * machine, every caller would look like the PC: see docs/design/04-local-and-deploy.md.
 */
export function fromThisPc(c: Context, allowedOrigins: readonly string[]): boolean {
  const address = socketAddress(c);
  if (!address || !LOOPBACK.test(address)) return false;
  if (PROXY_HEADERS.some((h) => c.req.header(h) !== undefined)) return false;
  const host = requestHost(c);
  if (!host || !LOOPBACK_HOST.test(host)) return false;
  const origin = c.req.header('origin');
  return origin === undefined || allowedOrigins.includes(origin);
}

/** Addresses kept before old windows are swept (at most once a minute). */
const SWEEP_AT = 10_000;
/** Past this even after a sweep, the map starts over: memory stays bounded. */
const HARD_CAP = 50_000;

export function rateLimit(limit: RateLimit, now: () => Date): MiddlewareHandler {
  const windowMs = limit.windowMinutes * 60_000;
  const hits = new Map<string, { start: number; count: number }>();
  let lastSweep = 0;
  return async (c, next) => {
    const t = now().getTime();
    // Forget old windows now and then, so the map cannot grow without end
    // (and a full map costs one sweep a minute, not one per request).
    if (hits.size > SWEEP_AT && t - lastSweep >= 60_000) {
      lastSweep = t;
      for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
      if (hits.size > HARD_CAP) hits.clear();
    }
    const key = clientAddress(c);
    const h = hits.get(key);
    if (!h || t - h.start >= windowMs) {
      hits.set(key, { start: t, count: 1 });
    } else if (++h.count > limit.max) {
      const minutes = Math.max(1, Math.ceil((h.start + windowMs - t) / 60_000));
      throw new ApiError(
        429,
        'too_many',
        `Too many sign-in requests from this device. Wait ${minutes === 1 ? 'a minute' : `${minutes} minutes`}, then try again.`,
      );
    }
    await next();
  };
}
