// Accounts (stage 4, part B): sign up with email (username optional),
// confirm the email with a 6-digit code, sign in with a password or a PIN,
// reset a forgotten password with a code, and keep personal details.
//
// Rules (docs/design/02-schema.md, app_users and auth_codes):
// - Passwords, PINs and codes are stored only as scrypt hashes (passwords.ts).
// - Codes work for 15 minutes and 5 tries; a new one at most once a minute.
// - Wrong codes also count per email and purpose across every code sent: 10
//   an hour, 20 a day (garp-stage4 S1); past that, no new code and no try
//   from other devices. On the PC that runs the API the limit is twice that
//   (RS1): other devices stop adding at their own limit, so someone else who
//   filled the window (for example by signing up first with your email)
//   always leaves the PC at least 10 an hour and 20 a day. Every try counts
//   for every device, and the count never starts over.
// - 5 wrong passwords in a row lock password sign-in for 15 minutes.
// - 5 wrong PINs in a row lock PIN sign-in until the next password sign-in
//   (or a password reset).
// - Each try is counted before the hash is checked (code tries under the
//   user's row lock), so tries sent at the same time can never get past a limit.
// - A user from before accounts (dev sign-in, no password) signs up with the
//   same email: the row and its id stay, so all the data stays.
import { randomInt } from 'node:crypto';
import {
  CODE_MAX_TRIES,
  CODE_RESEND_SECONDS,
  CODE_TTL_MINUTES,
  CODE_WRONG_PER_DAY,
  CODE_WRONG_PER_HOUR,
  PASSWORD_LOCK_MINUTES,
  PASSWORD_MAX_TRIES,
  PIN_MAX_TRIES,
  PROFILE_FIELDS,
  REGISTER_FIELDS,
  checkCode,
  checkEmail,
  checkPassword,
  checkPin,
  devUserId,
  displayNameOf,
  newId,
  normalizeEmail,
  normalizeTimestamp,
  profileValues,
  registerValues,
  todayLocal,
  type AccountUser,
  type CodeSent,
  type Delivery,
  type ResetDone,
  type SignedIn,
} from '@nami/shared';
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db, Queryable } from '../db/client';
import { app_users, auth_codes } from '../db/schema';
import { sqlState } from '../db/sqlstate';
import { ApiError, badRequest } from '../errors';
import { codeEmail, type CodePurpose, type Mailer } from '../mail/mailer';
import { dummyVerify, hashSecret, verifySecret } from './passwords';
import { loadUser, loadUserByEmail, loadUserByIdentifier, loadUserByUsername, startUser, toAccountUser, type UserRecord } from './users';
import type { DevAuth } from './verifier';

export interface AccountDeps {
  db: Db;
  auth: DevAuth;
  mailer: Mailer;
  /** The clock (tests move it forward to expire codes and locks). */
  now: () => Date;
}

const MINUTE = 60_000;
const at = (ts: string | null): number => (ts ? Date.parse(normalizeTimestamp(ts)!) : 0);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ---- request bodies -------------------------------------------------------------

/** A JSON object with only the given keys, as strings (missing ones are ''). */
function fields<K extends string>(body: unknown, keys: readonly K[], required: readonly K[] = []): Record<K, string> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('The body must be a JSON object');
  const unknown = Object.keys(body).filter((k) => !(keys as readonly string[]).includes(k));
  if (unknown.length) throw badRequest('Unknown fields', unknown.map((k) => `${k}: not a field here`));
  const out = {} as Record<K, string>;
  const wrong: string[] = [];
  for (const k of keys) {
    const v = (body as Record<string, unknown>)[k];
    if (v === undefined || v === null) {
      if (required.includes(k)) wrong.push(`${k}: required`);
      out[k] = '';
    } else if (typeof v !== 'string' || v.length > 1000) {
      wrong.push(`${k}: must be text`);
      out[k] = '';
    } else {
      out[k] = v;
    }
  }
  if (wrong.length) throw badRequest('Check the request', wrong);
  return out;
}

const fieldErrors = (message: string, errors: Record<string, string>) =>
  badRequest(message, Object.entries(errors).map(([k, v]) => `${k}: ${v}`));

// ---- tokens and codes ------------------------------------------------------------

async function signedIn(deps: AccountDeps, user: UserRecord): Promise<SignedIn> {
  const { token, expiresIn } = await deps.auth.issue(user.id, user.session_version);
  return { access_token: token, token_type: 'Bearer', expires_in: expiresIn, user: toAccountUser(user) };
}

/** 6 random digits, 000000 to 999999. */
function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * When a code row's last try can have happened: when it was used or replaced
 * (`used_at`), or else when it expired. The row has no time per try, so the
 * window counts a code's tries as late as they could be: never too few.
 */
const lastTryAt = sql`least(coalesce(${auth_codes.used_at}, ${auth_codes.expires_at}), ${auth_codes.expires_at})`;

/**
 * Wrong codes for this user and purpose in the last hour and the last day
 * (garp-stage4 S1). A code row keeps its wrong tries after a newer code
 * replaced it (rows are kept for a day), and the right try is taken back
 * when a code works, so `tries` adds up to the wrong ones only.
 */
async function wrongCodes(q: Queryable, userId: string, purpose: CodePurpose, now: Date): Promise<{ hour: number; day: number }> {
  const hourAgo = new Date(now.getTime() - HOUR).toISOString();
  const dayAgo = new Date(now.getTime() - DAY).toISOString();
  const [r] = await q
    .select({
      hour: sql<number>`coalesce(sum(${auth_codes.tries}) filter (where ${lastTryAt} > ${hourAgo}::timestamptz), 0)::int`,
      day: sql<number>`coalesce(sum(${auth_codes.tries}), 0)::int`,
    })
    .from(auth_codes)
    .where(and(eq(auth_codes.user_id, userId), eq(auth_codes.purpose, purpose), sql`${lastTryAt} > ${dayAgo}::timestamptz`));
  return { hour: Number(r?.hour ?? 0), day: Number(r?.day ?? 0) };
}

type Counts = { hour: number; day: number };

/**
 * Where a code request comes from (garp-stage4 RS1): `onPc`, the PC that runs
 * the API; `pcRule`, whether this API tells the PC apart at all (server.ts
 * does; without it, nobody is "on the PC" and the answers do not mention it).
 */
export interface CodeCaller {
  onPc: boolean;
  pcRule: boolean;
}
const NO_PC_RULE: CodeCaller = { onPc: false, pcRule: false };

/** The wrong-code window per email (S1) on other devices than the PC. */
const ELSEWHERE: Counts = { hour: CODE_WRONG_PER_HOUR, day: CODE_WRONG_PER_DAY };
/**
 * On the PC (RS1): twice that. Other devices add no try once the count
 * reaches their limit, so they can never use up the PC's second half; anyone
 * else who reaches the API from the PC itself still gets a limit.
 */
const ON_PC: Counts = { hour: 2 * CODE_WRONG_PER_HOUR, day: 2 * CODE_WRONG_PER_DAY };
const limitFor = (caller: CodeCaller): Counts => (caller.onPc ? ON_PC : ELSEWHERE);

/** Wrong codes the window still allows (0: none). */
const codesLeft = (w: Counts, limit: Counts) => Math.max(0, Math.min(limit.hour - w.hour, limit.day - w.day));

/** How long to wait, in words, once the window is full. */
const waitFor = (w: Counts, limit: Counts) => (w.day >= limit.day ? 'a day' : 'about an hour');

/** Where the owner gets past a window someone else filled (RS1). */
const ON_THE_PC = 'on the PC that runs the API (its web app, or the phone on the USB cable)';

/** 'code': asking for a new code (sign-up, resend, forgot); 'try': typing one in (verify, reset). */
type Asked = 'code' | 'try';

/**
 * What still works on the PC once this window is full (RS1), or null where
 * pointing there would not help: no PC rule in this API, the caller is on the
 * PC already, or the PC's own window is full too.
 */
function onThePc(w: Counts, purpose: CodePurpose, caller: CodeCaller, asked: Asked): string | null {
  if (!caller.pcRule || caller.onPc || codesLeft(w, ON_PC) === 0) return null;
  if (purpose === 'reset') return `${ON_THE_PC} you can reset it now`;
  return asked === 'try' ? `${ON_THE_PC} you can enter your code now, or sign up again` : `${ON_THE_PC} you can sign up now`;
}

/**
 * The answer once the window is full. Anyone who knows an email can fill its
 * reset window with wrong codes, and anyone can fill a waiting sign-up's
 * window (self-review finding 2, garp-stage4 RS1: the trade-off of a limit
 * per email). So the answers say what still works.
 */
function tooManyCodes(w: Counts, limit: Counts, purpose: CodePurpose, caller: CodeCaller, asked: Asked): ApiError {
  const when = w.day >= limit.day ? 'day' : 'hour';
  const pc = onThePc(w, purpose, caller, asked);
  let notYou = '';
  if (purpose === 'reset') {
    notYou = ` If you did not ask for these codes, someone else did: your password and PIN still sign in as before${pc ? `, and ${pc}` : ''}.`;
  } else if (pc) {
    notYou = ` If you did not try these codes, someone else did: ${pc}.`;
  }
  return new ApiError(429, 'too_many', `Too many wrong codes for this email in the last ${when}. Wait ${waitFor(w, limit)}, then ask for a new code.${notYou}`);
}

/**
 * Keeps a new code for this user and purpose, or returns why not: one was
 * made less than a minute ago, or too many wrong codes were tried in the last
 * hour or day (the caller's limit, RS1). Older codes stop working at once but
 * stay a day, so their wrong tries keep counting. Run it inside a
 * transaction: it locks the user's row first, so two requests at the same
 * moment (a double tap on "Send a new code") cannot both make a code.
 */
async function saveCode(q: Queryable, userId: string, purpose: CodePurpose, codeHash: string, now: Date, caller: CodeCaller): Promise<ApiError | null> {
  await q.select({ id: app_users.id }).from(app_users).where(eq(app_users.id, userId)).for('update');
  const limit = limitFor(caller);
  const wrong = await wrongCodes(q, userId, purpose, now);
  if (codesLeft(wrong, limit) === 0) return tooManyCodes(wrong, limit, purpose, caller, 'code');
  const [last] = await q
    .select({ created_at: auth_codes.created_at })
    .from(auth_codes)
    .where(and(eq(auth_codes.user_id, userId), eq(auth_codes.purpose, purpose), isNull(auth_codes.used_at)))
    .orderBy(desc(auth_codes.created_at))
    .limit(1);
  if (last && now.getTime() - at(last.created_at) < CODE_RESEND_SECONDS * 1000) return tooSoon();
  const mine = and(eq(auth_codes.user_id, userId), eq(auth_codes.purpose, purpose));
  await q.update(auth_codes).set({ used_at: now.toISOString() }).where(and(mine, isNull(auth_codes.used_at)));
  await q.delete(auth_codes).where(and(mine, lt(auth_codes.expires_at, new Date(now.getTime() - DAY).toISOString())));
  await q.insert(auth_codes).values({
    id: newId(),
    user_id: userId,
    purpose,
    code_hash: codeHash,
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + CODE_TTL_MINUTES * MINUTE).toISOString(),
  });
  return null;
}

const tooSoon = () => new ApiError(429, 'too_many', 'A code was sent less than a minute ago. Wait a minute, then ask for a new one.');
const codeExpired = () => new ApiError(400, 'code_expired', 'This code has expired or was used up. Ask for a new one.');

/**
 * Uses up the newest code if it matches. Every try is taken first (also the
 * right one, which is given back when it works), and no try is taken once
 * the hour or day has too many wrong codes, so even the right code waits.
 * The window check and the try are taken together under the user's row lock,
 * so guesses sent at the same moment cannot pass the limit (self-review
 * finding 1). `whenRight` runs only for the right code, before it is used up:
 * if it throws (a rule that needs the account, or the sign-up password), the
 * try is given back and the code still works, and nothing about the account
 * shows before that. The window is the caller's (`caller`, RS1: twice as
 * large on the PC).
 */
async function useCode(
  deps: AccountDeps,
  userId: string,
  purpose: CodePurpose,
  code: string,
  opts: { whenRight?: () => void | Promise<void>; caller: CodeCaller },
): Promise<void> {
  const now = deps.now();
  const limit = limitFor(opts.caller);
  const { row, wrong, tries } = await deps.db.transaction(async (tx) => {
    await tx.select({ id: app_users.id }).from(app_users).where(eq(app_users.id, userId)).for('update');
    const [newest] = await tx
      .select()
      .from(auth_codes)
      .where(and(eq(auth_codes.user_id, userId), eq(auth_codes.purpose, purpose), isNull(auth_codes.used_at)))
      .orderBy(desc(auth_codes.created_at))
      .limit(1);
    if (!newest || at(newest.expires_at) <= now.getTime()) throw codeExpired();
    const w = await wrongCodes(tx, userId, purpose, now);
    if (codesLeft(w, limit) === 0) throw tooManyCodes(w, limit, purpose, opts.caller, 'try');
    // Take one try first (only while this code has tries left), then check.
    const [taken] = await tx
      .update(auth_codes)
      .set({ tries: sql`${auth_codes.tries} + 1` })
      .where(and(eq(auth_codes.id, newest.id), isNull(auth_codes.used_at), lt(auth_codes.tries, CODE_MAX_TRIES)))
      .returning({ tries: auth_codes.tries });
    if (!taken) throw codeExpired();
    return { row: newest, wrong: w, tries: taken.tries };
  });
  if (!(await verifySecret(code.trim(), row.code_hash))) {
    const after = { hour: wrong.hour + 1, day: wrong.day + 1 };
    const window = codesLeft(after, limit);
    const left = Math.min(CODE_MAX_TRIES - tries, window);
    if (left > 0) throw new ApiError(400, 'code_wrong', `The code is wrong. ${plural(left, 'try', 'tries')} left.`);
    if (window === 0) {
      const pc = onThePc(after, purpose, opts.caller, 'try');
      throw new ApiError(
        400,
        'code_wrong',
        `The code is wrong, and that was the last try for now: too many wrong codes for this email. Wait ${waitFor(after, limit)}, then ask for a new code.` +
          (pc ? ` Or, ${pc}.` : ''),
      );
    }
    throw new ApiError(400, 'code_wrong', 'The code is wrong, and that was the last try. Ask for a new code.');
  }
  const giveBack = sql`greatest(${auth_codes.tries} - 1, 0)`;
  try {
    await opts.whenRight?.();
  } catch (e) {
    await deps.db.update(auth_codes).set({ tries: giveBack }).where(and(eq(auth_codes.id, row.id), isNull(auth_codes.used_at)));
    throw e;
  }
  const [used] = await deps.db
    .update(auth_codes)
    .set({ used_at: now.toISOString(), tries: giveBack })
    .where(and(eq(auth_codes.id, row.id), isNull(auth_codes.used_at)))
    .returning({ id: auth_codes.id });
  if (!used) throw codeExpired();
}

/** A new code for one user, saved under the row lock (see saveCode); the error says why not. */
function newCodeFor(deps: AccountDeps, userId: string, purpose: CodePurpose, codeHash: string, caller: CodeCaller): Promise<ApiError | null> {
  return deps.db.transaction((tx) => saveCode(tx, userId, purpose, codeHash, deps.now(), caller));
}

/**
 * Sends a code. The code itself is never logged. When sending fails, the
 * saved code is dropped: it never went out, so asking again must not have
 * to wait a minute.
 */
async function sendCode(deps: AccountDeps, userId: string, email: string, purpose: CodePurpose, code: string): Promise<Delivery> {
  try {
    return await deps.mailer.send(codeEmail(purpose, email, code));
  } catch (e) {
    console.error(`[nami-api] could not send the ${purpose} email:`, e instanceof Error ? e.message : String(e));
    await deps.db
      .delete(auth_codes)
      .where(and(eq(auth_codes.user_id, userId), eq(auth_codes.purpose, purpose), isNull(auth_codes.used_at)))
      .catch(() => {});
    throw new ApiError(
      503,
      'email_failed',
      'The email could not be sent. Check the email settings on the PC (README, "Email setup at home"), then ask for a new code in a minute.',
    );
  }
}

const usernameTaken = () => new ApiError(409, 'username_taken', 'This username is taken. Pick another one, or leave it empty.');

/**
 * Makes sure `username` can be used by `ownerId` (null: a new account). A
 * confirmed account keeps its username; a sign-up that was never confirmed
 * does not hold one, so it loses the name to whoever asks for it next.
 */
async function claimUsername(q: Queryable, username: string, ownerId: string | null): Promise<void> {
  const other = await loadUserByUsername(q, username);
  if (!other || other.id === ownerId) return;
  if (other.email_verified_at) throw usernameTaken();
  await q.update(app_users).set({ username: null }).where(eq(app_users.id, other.id));
}

/** Duplicate email or username (two sign-ups at the same moment) as a clear 409. */
function duplicateOr(e: unknown): unknown {
  if (sqlState(e) !== '23505') return e;
  const text = String((e as { cause?: { constraint?: string } })?.cause?.constraint ?? (e as Error)?.message ?? '');
  return text.includes('username')
    ? usernameTaken()
    : new ApiError(409, 'email_taken', 'An account with this email already exists. Sign in, or use "Forgot password".');
}

// ---- sign up and confirm ----------------------------------------------------------

/**
 * POST /auth/register: saves the account (not yet usable) and emails a code.
 * `caller`: where the request comes from (RS1: the PC has a larger code
 * window); by default another device, with no PC rule. The same for the
 * other code endpoints below.
 */
export async function register(deps: AccountDeps, body: unknown, caller: CodeCaller = NO_PC_RULE): Promise<CodeSent> {
  const input = fields(body, REGISTER_FIELDS, ['email', 'password', 'first_name', 'last_name', 'birth_date']);
  const now = deps.now();
  const r = registerValues(input, todayLocal(now));
  if (!r.ok) throw fieldErrors('Check the sign-up details', r.errors);
  const v = r.values;
  const passwordHash = await hashSecret(v.password);
  const code = newCode();
  const codeHash = await hashSecret(code);
  const details = {
    username: v.username,
    first_name: v.first_name,
    middle_name: v.middle_name,
    last_name: v.last_name,
    suffix: v.suffix,
    birth_date: v.birth_date,
    mobile_number: v.mobile_number,
    address: v.address,
    display_name: displayNameOf(v),
    password_hash: passwordHash,
    password_failures: 0,
    password_locked_until: null,
    pin_hash: null,
    pin_failures: 0,
    pin_locked_at: null,
    updated_at: now.toISOString(),
  };
  let userId: string;
  try {
    userId = await deps.db.transaction(async (tx) => {
      const existing = await loadUserByEmail(tx, v.email);
      if (existing?.email_verified_at && existing.password_hash) {
        throw new ApiError(409, 'email_taken', 'An account with this email already exists. Sign in, or use "Forgot password".');
      }
      if (existing && !caller.onPc) {
        // Stage 5, the user's option A: a sign-up whose code still works is
        // replaced only from the PC that runs the API. From anywhere else,
        // whoever knows the email could otherwise replace the owner's sign-up
        // (and its password) again and again while the owner types the code.
        await tx.select({ id: app_users.id }).from(app_users).where(eq(app_users.id, existing.id)).for('update');
        const waiting = await liveSignUpCode(tx, existing.id, now);
        if (waiting) throw signUpWaiting(waiting, now, caller);
      }
      if (v.username) await claimUsername(tx, v.username, existing?.id ?? null);
      let id: string;
      if (existing) {
        // Not a finished account: a sign-up still waiting for its code, or a
        // user from before accounts (no password; the dev sign-in may have
        // marked it confirmed). The new details replace the old ones, and the
        // id, so all the data, stays. It is unconfirmed again until the code
        // AND this new password are given (verifyEmail), and every older
        // token stops working (the session version goes up).
        id = existing.id;
        await tx
          .update(app_users)
          .set({ ...details, email_verified_at: null, session_version: sql`${app_users.session_version} + 1` })
          .where(eq(app_users.id, id));
      } else {
        // The id comes from the email, as with the dev sign-in before: after a
        // server database reset the same email gets the same id again, so the
        // phone opens the same data and "Upload this phone's data" puts it back
        // (03-sync.md, section 13).
        id = devUserId(v.email);
        await tx.insert(app_users).values({ id, email: v.email, ...details });
        await startUser(tx, id);
      }
      const refused = await saveCode(tx, id, 'verify', codeHash, now, caller);
      if (refused) throw refused;
      return id;
    });
  } catch (e) {
    throw duplicateOr(e);
  }
  return { ok: true, email: v.email, delivery: await sendCode(deps, userId, v.email, 'verify', code) };
}

/** The expiry of this user's sign-up code while it still works (unused, not expired, tries left), else null. */
async function liveSignUpCode(q: Queryable, userId: string, now: Date): Promise<string | null> {
  const [code] = await q
    .select({ expires_at: auth_codes.expires_at })
    .from(auth_codes)
    .where(
      and(
        eq(auth_codes.user_id, userId),
        eq(auth_codes.purpose, 'verify'),
        isNull(auth_codes.used_at),
        lt(auth_codes.tries, CODE_MAX_TRIES),
        gt(auth_codes.expires_at, now.toISOString()),
      ),
    )
    .orderBy(desc(auth_codes.expires_at))
    .limit(1);
  return code ? code.expires_at : null;
}

/** Stage 5 (option A): the answer to a sign-up again from another device while the code still works. */
function signUpWaiting(expiresAt: string, now: Date, caller: CodeCaller): ApiError {
  const minutes = Math.max(1, Math.ceil((at(expiresAt) - now.getTime()) / MINUTE));
  const pc = caller.pcRule ? ' To start over now with new details, sign up again on the PC that runs NAMI.' : '';
  return new ApiError(
    409,
    'signup_waiting',
    `A sign-up for this email is waiting for its code, which works for ${minutes} more minute${minutes === 1 ? '' : 's'}. Enter the code from the email to finish (Confirm your email), or sign up again after it expires.${pc}`,
  );
}

const wrongSignUpPassword = () =>
  new ApiError(401, 'bad_credentials', 'The password is wrong: use the one you chose when you signed up. Forgot it? Sign up again with this email.');

/**
 * POST /auth/verify: { email, code, password }. The code from the email and
 * the password chosen at sign-up confirm the email; the answer signs the user
 * in. The password matters: if someone else signs up again with this email
 * (with their own password), the owner's code cannot confirm that account.
 * The code is checked first, the password only for the right code (re-check
 * RS1): someone without the code can neither lock the password (which would
 * block the owner, also on the PC) nor guess it.
 */
export async function verifyEmail(deps: AccountDeps, body: unknown, caller: CodeCaller = NO_PC_RULE): Promise<SignedIn> {
  const input = fields(body, ['email', 'code', 'password'] as const, ['email', 'code', 'password']);
  if (checkCode(input.code)) throw badCode(input.code);
  const user = await loadUserByEmail(deps.db, input.email);
  // No sign-up waiting (no account, already confirmed, or from before
  // accounts): one answer for all, and the same hashing time.
  if (!user || !user.password_hash || user.email_verified_at) {
    await dummyVerify(input.password);
    throw codeExpired();
  }
  // The right code, then the password: wrong passwords count like at sign-in
  // (5, then a 15-minute lock), and give the code's try back.
  await useCode(deps, user.id, 'verify', input.code, {
    caller,
    whenRight: async () => {
      await checkUserPassword(deps, user, input.password, wrongSignUpPassword);
    },
  });
  return signedIn(deps, await confirmSignUp(deps, user.id, user.password_hash));
}

/**
 * Confirms the sign-up that verifyEmail checked, and only that one
 * (garp-stage4 RN3): the row must still be unconfirmed and still have the
 * password hash the password was checked against. A new sign-up with the same
 * email that landed after the code was used has a new hash (every hash has
 * its own salt), so it is never confirmed with the other person's password;
 * the answer is then code_expired, as for any replaced code. Exported for the
 * tests.
 */
export async function confirmSignUp(deps: AccountDeps, userId: string, checkedHash: string): Promise<UserRecord> {
  const now = deps.now().toISOString();
  const [done] = await deps.db
    .update(app_users)
    .set({
      email_verified_at: now,
      password_failures: 0,
      password_locked_until: null,
      // Tokens from before this moment (none should exist) never work.
      session_version: sql`${app_users.session_version} + 1`,
      updated_at: now,
    })
    .where(and(eq(app_users.id, userId), isNull(app_users.email_verified_at), eq(app_users.password_hash, checkedHash)))
    .returning();
  if (!done) throw codeExpired();
  return done;
}

/** A code that is not even 6 digits (not counted as a try). */
function badCode(code: string): ApiError {
  return badRequest('Check the code', [`code: ${checkCode(code)}`]);
}

/**
 * POST /auth/resend: a new sign-up code. Answers the same whether or not the
 * email has a sign-up waiting, except 429 for a sign-up that is waiting: a
 * code less than a minute ago, or too many wrong codes (S1; on the PC twice as
 * many, RS1). Anyone may try a waiting sign-up's code (verifyEmail checks the
 * code before the password), so every wrong try counts against the window.
 */
export async function resendCode(deps: AccountDeps, body: unknown, caller: CodeCaller = NO_PC_RULE): Promise<CodeSent> {
  const input = fields(body, ['email'] as const, ['email']);
  if (checkEmail(input.email)) throw fieldErrors('Check the email', { email: checkEmail(input.email)! });
  const email = normalizeEmail(input.email);
  const user = await loadUserByEmail(deps.db, email);
  if (user && !user.email_verified_at && user.password_hash) {
    const code = newCode();
    const refused = await newCodeFor(deps, user.id, 'verify', await hashSecret(code), caller);
    if (refused) throw refused;
    return { ok: true, email, delivery: await sendCode(deps, user.id, email, 'verify', code) };
  }
  return { ok: true, email, delivery: deps.mailer.deliveryFor(email) };
}

// ---- forgot password -------------------------------------------------------------

/**
 * POST /auth/forgot: emails a reset code. Answers the same whether or not the
 * email has an account, except 429 for an account: a code less than a minute
 * ago, or too many wrong codes (S1). Both only follow earlier calls for that
 * email, and wrong codes already show that it has an account (written down
 * in the README, "What the answers reveal").
 */
export async function forgotPassword(deps: AccountDeps, body: unknown, caller: CodeCaller = NO_PC_RULE): Promise<CodeSent> {
  const input = fields(body, ['email'] as const, ['email']);
  if (checkEmail(input.email)) throw fieldErrors('Check the email', { email: checkEmail(input.email)! });
  const email = normalizeEmail(input.email);
  const user = await loadUserByEmail(deps.db, email);
  if (user && user.email_verified_at && user.password_hash) {
    const code = newCode();
    const refused = await newCodeFor(deps, user.id, 'reset', await hashSecret(code), caller);
    if (refused) throw refused;
    return { ok: true, email, delivery: await sendCode(deps, user.id, email, 'reset', code) };
  }
  return { ok: true, email, delivery: deps.mailer.deliveryFor(email) };
}

/**
 * POST /auth/reset: code + new password. Unlocks password sign-in, removes
 * the PIN (the answer says whether there was one), and ends the sign-in on
 * every other device (the session version goes up).
 */
export async function resetPassword(deps: AccountDeps, body: unknown, caller: CodeCaller = NO_PC_RULE): Promise<ResetDone> {
  const input = fields(body, ['email', 'code', 'password'] as const, ['email', 'code', 'password']);
  if (checkCode(input.code)) throw badCode(input.code);
  // The password rules first, the same for every email (N1: no silent probe for accounts).
  const ruleError = checkPassword(input.password, { email: input.email.trim() });
  if (ruleError) throw fieldErrors('Check the new password', { password: ruleError });
  const user = await loadUserByEmail(deps.db, input.email);
  if (!user || !user.password_hash) {
    await dummyVerify(input.code);
    throw codeExpired();
  }
  // The rule that needs the account (not the username) answers only after the
  // right code, and then the code still works (self-review finding 3).
  await useCode(deps, user.id, 'reset', input.code, {
    caller,
    whenRight: () => {
      const pwError = checkPassword(input.password, { email: user.email, username: user.username });
      if (pwError) throw fieldErrors('Check the new password', { password: pwError });
    },
  });
  const now = deps.now().toISOString();
  const [done] = await deps.db
    .update(app_users)
    .set({
      password_hash: await hashSecret(input.password),
      password_failures: 0,
      password_locked_until: null,
      // The PIN goes too (garp-stage4 S2): someone who knew the old password
      // may have set it. The apps offer to set a new one.
      pin_hash: null,
      pin_failures: 0,
      pin_locked_at: null,
      session_version: sql`${app_users.session_version} + 1`,
      updated_at: now,
    })
    .where(eq(app_users.id, user.id))
    .returning();
  return { ...(await signedIn(deps, done!)), pin_removed: user.pin_hash !== null };
}

// ---- sign in -----------------------------------------------------------------------

const wrongPassword = () => new ApiError(401, 'bad_credentials', 'The email, username or password is wrong.');

function lockedFor(until: number, now: number): ApiError {
  const minutes = Math.max(1, Math.ceil((until - now) / MINUTE));
  return new ApiError(
    429,
    'locked',
    `Too many wrong passwords. Password sign-in is locked for ${plural(minutes, 'more minute', 'more minutes')}. You can also reset your password with "Forgot password".`,
  );
}

/**
 * Checks a user's password with the lock rules. Wrong: counts the try (and
 * locks after 5); right: clears the count and unlocks the PIN.
 * `wrong` is the error for a wrong password (401 at sign-in, 403 when already signed in).
 */
async function checkUserPassword(deps: AccountDeps, user: UserRecord, password: string, wrong: () => ApiError): Promise<UserRecord> {
  const now = deps.now();
  if (!user.password_hash) throw wrong();
  // Take one try first: only while not locked and under the limit.
  const [taken] = await deps.db
    .update(app_users)
    .set({ password_failures: sql`${app_users.password_failures} + 1` })
    .where(
      and(
        eq(app_users.id, user.id),
        or(isNull(app_users.password_locked_until), lt(app_users.password_locked_until, now.toISOString())),
        lt(app_users.password_failures, PASSWORD_MAX_TRIES),
      ),
    )
    .returning({ failures: app_users.password_failures, locked_until: app_users.password_locked_until });
  if (!taken) {
    const fresh = await loadUser(deps.db, user.id);
    const until = at(fresh?.password_locked_until ?? null);
    if (until > now.getTime()) throw lockedFor(until, now.getTime());
    // A lock that has run out, or tries used up by requests at the same time: start a new lock.
    const lockUntil = now.getTime() + PASSWORD_LOCK_MINUTES * MINUTE;
    await deps.db
      .update(app_users)
      .set({ password_failures: 0, password_locked_until: new Date(lockUntil).toISOString() })
      .where(eq(app_users.id, user.id));
    throw lockedFor(lockUntil, now.getTime());
  }
  if (!(await verifySecret(password, user.password_hash))) {
    if (taken.failures >= PASSWORD_MAX_TRIES) {
      const lockUntil = now.getTime() + PASSWORD_LOCK_MINUTES * MINUTE;
      await deps.db
        .update(app_users)
        .set({ password_failures: 0, password_locked_until: new Date(lockUntil).toISOString() })
        .where(eq(app_users.id, user.id));
      throw lockedFor(lockUntil, now.getTime());
    }
    throw wrong();
  }
  const [ok] = await deps.db
    .update(app_users)
    .set({ password_failures: 0, password_locked_until: null, pin_failures: 0, pin_locked_at: null })
    .where(eq(app_users.id, user.id))
    .returning();
  return ok!;
}

const pinLocked = () =>
  new ApiError(429, 'pin_locked', 'PIN sign-in is locked after 5 wrong PINs. Sign in with your password once to unlock it.');

/** POST /auth/login: { identifier, password } or { identifier, pin }. */
export async function login(deps: AccountDeps, body: unknown): Promise<SignedIn> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('The body must be a JSON object');
  const withPin = 'pin' in body;
  const input = withPin
    ? { ...fields(body, ['identifier', 'pin'] as const, ['identifier', 'pin']), password: '' }
    : { ...fields(body, ['identifier', 'password'] as const, ['identifier', 'password']), pin: '' };
  const user = await loadUserByIdentifier(deps.db, input.identifier);

  if (!withPin) {
    if (!user) {
      await dummyVerify(input.password);
      throw wrongPassword();
    }
    if (!user.password_hash) {
      throw new ApiError(
        401,
        'not_registered',
        'This email has data from before accounts existed. Choose "Create account" with this same email to keep it.',
      );
    }
    const ok = await checkUserPassword(deps, user, input.password, wrongPassword);
    if (!ok.email_verified_at) {
      throw new ApiError(403, 'not_verified', 'Confirm your email first: enter the code we sent. You can ask for a new code.');
    }
    return signedIn(deps, ok);
  }

  // PIN: only a confirmed account with a PIN; locked after 5 wrong ones.
  if (!user || !user.pin_hash || !user.email_verified_at) {
    await dummyVerify(input.pin);
    throw new ApiError(401, 'bad_credentials', 'The email, username or PIN is wrong.');
  }
  const [taken] = await deps.db
    .update(app_users)
    .set({ pin_failures: sql`${app_users.pin_failures} + 1` })
    .where(and(eq(app_users.id, user.id), isNull(app_users.pin_locked_at), lt(app_users.pin_failures, PIN_MAX_TRIES)))
    .returning({ failures: app_users.pin_failures });
  if (!taken) {
    await deps.db
      .update(app_users)
      .set({ pin_locked_at: sql`coalesce(${app_users.pin_locked_at}, ${deps.now().toISOString()}::timestamptz)` })
      .where(eq(app_users.id, user.id));
    throw pinLocked();
  }
  if (!(await verifySecret(input.pin, user.pin_hash))) {
    const left = PIN_MAX_TRIES - taken.failures;
    if (left <= 0) {
      await deps.db.update(app_users).set({ pin_locked_at: deps.now().toISOString() }).where(eq(app_users.id, user.id));
      throw new ApiError(429, 'pin_locked', 'That was the 5th wrong PIN, so PIN sign-in is now locked. Sign in with your password once to unlock it.');
    }
    throw new ApiError(401, 'bad_credentials', `Wrong PIN. ${plural(left, 'try', 'tries')} left before PIN sign-in locks.`);
  }
  const [ok] = await deps.db.update(app_users).set({ pin_failures: 0 }).where(eq(app_users.id, user.id)).returning();
  return signedIn(deps, ok!);
}

// ---- signed in: details and PIN --------------------------------------------------

const wrongPasswordHere = () => new ApiError(403, 'bad_credentials', 'The password is wrong.');

async function signedInUser(deps: AccountDeps, userId: string): Promise<UserRecord> {
  const user = await loadUser(deps.db, userId);
  if (!user) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
  return user;
}

/** POST /account/profile: personal details (and the username). */
export async function updateProfile(deps: AccountDeps, userId: string, body: unknown): Promise<{ user: AccountUser }> {
  const input = fields(body, PROFILE_FIELDS, ['first_name', 'last_name', 'birth_date']);
  const now = deps.now();
  const r = profileValues(input, todayLocal(now));
  if (!r.ok) throw fieldErrors('Check your details', r.errors);
  const v = r.values;
  try {
    const user = await deps.db.transaction(async (tx) => {
      if (v.username) await claimUsername(tx, v.username, userId);
      const [u] = await tx
        .update(app_users)
        .set({ ...v, display_name: displayNameOf(v), updated_at: now.toISOString() })
        .where(eq(app_users.id, userId))
        .returning();
      return u;
    });
    if (!user) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
    return { user: toAccountUser(user) };
  } catch (e) {
    throw duplicateOr(e);
  }
}

/** POST /account/pin: { password, pin } sets or changes the PIN. */
export async function setPin(deps: AccountDeps, userId: string, body: unknown): Promise<{ user: AccountUser }> {
  const input = fields(body, ['password', 'pin'] as const, ['password', 'pin']);
  const pinError = checkPin(input.pin);
  if (pinError) throw fieldErrors('Check the PIN', { pin: pinError });
  const user = await checkUserPassword(deps, await signedInUser(deps, userId), input.password, wrongPasswordHere);
  const [u] = await deps.db
    .update(app_users)
    .set({ pin_hash: await hashSecret(input.pin), pin_failures: 0, pin_locked_at: null, updated_at: deps.now().toISOString() })
    .where(eq(app_users.id, user.id))
    .returning();
  return { user: toAccountUser(u!) };
}

/** POST /account/pin/remove: { password } turns PIN sign-in off. */
export async function removePin(deps: AccountDeps, userId: string, body: unknown): Promise<{ user: AccountUser }> {
  const input = fields(body, ['password'] as const, ['password']);
  const user = await checkUserPassword(deps, await signedInUser(deps, userId), input.password, wrongPasswordHere);
  const [u] = await deps.db
    .update(app_users)
    .set({ pin_hash: null, pin_failures: 0, pin_locked_at: null, updated_at: deps.now().toISOString() })
    .where(eq(app_users.id, user.id))
    .returning();
  return { user: toAccountUser(u!) };
}
