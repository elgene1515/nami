// Accounts (stage 4, part B): the rules for signing up, personal details,
// passwords, PINs and email codes, shared by the API (which enforces them)
// and both apps (which check a form before sending it). Plain functions, no
// zod, so a form gets one message per field.
//
// No Unicode property escapes (\p{L}) in the patterns: the phone's JavaScript
// engine may not compile them, and a regex it refuses breaks the whole app.
import { isCalendarDate } from './dates';
import { normalizeEmail } from './ids';
import { isSafeText } from './text';

export const EMAIL_MAX = 254;
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const PIN_LENGTH = 6;
export const NAME_MAX = 60;
export const SUFFIX_MAX = 10;
export const ADDRESS_MAX = 200;
export const BIRTH_DATE_MIN = '1900-01-01';

/** Email codes: 6 digits, good for 15 minutes and 5 tries; a new one at most once a minute. */
export const CODE_LENGTH = 6;
export const CODE_TTL_MINUTES = 15;
export const CODE_MAX_TRIES = 5;
export const CODE_RESEND_SECONDS = 60;
/**
 * Wrong codes per email and purpose (sign-up or reset), counted across every
 * code sent, so asking for a new code never gives new guesses (garp-stage4 S1).
 * Past either limit, no new code is sent and no code is accepted until the
 * window has passed.
 */
export const CODE_WRONG_PER_HOUR = 10;
export const CODE_WRONG_PER_DAY = 20;
/** 5 wrong passwords in a row lock password sign-in for 15 minutes. */
export const PASSWORD_MAX_TRIES = 5;
export const PASSWORD_LOCK_MINUTES = 15;
/** 5 wrong PINs in a row lock PIN sign-in until the next password sign-in. */
export const PIN_MAX_TRIES = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
/** Characters a name never has: digits, control characters and symbols. */
const NOT_IN_NAME_RE = /[\u0000-\u001f\u007f0-9<>{}[\]()@#$%^&*_=+|\\/:;"?!~`,]/;
const SUFFIX_RE = /^[A-Za-z0-9](?:[A-Za-z0-9. ]*[A-Za-z0-9.])?$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MOBILE_RE = /^\+?\d{7,15}$/;
const PIN_RE = /^\d{6}$/;
const CODE_RE = /^\d{6}$/;

// ---- single fields ------------------------------------------------------------

/** null when fine, else what is wrong (for the field under the input). */
export function checkEmail(value: string): string | null {
  const v = value.trim();
  if (!v) return 'Enter your email';
  if (v.length > EMAIL_MAX || !EMAIL_RE.test(v) || !isSafeText(v)) return 'Enter a full email address, like name@example.com';
  return null;
}

/** Usernames are kept in lower case; letters, digits, dots, dashes and underscores. */
export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function checkUsername(value: string): string | null {
  const v = normalizeUsername(value);
  if (v.length < USERNAME_MIN || v.length > USERNAME_MAX) return `${USERNAME_MIN} to ${USERNAME_MAX} characters`;
  if (!USERNAME_RE.test(v)) return 'Letters, digits, dots, dashes or underscores; start and end with a letter or digit';
  return null;
}

/**
 * Stage 5: the name on Home ("Hi, Ana!"): the first name, else the username,
 * else the part of the email before the @.
 */
export function greetingName(u: { first_name?: string | null; username?: string | null; email: string }): string {
  const first = u.first_name?.trim().replace(/\s+/g, ' ');
  if (first) return first;
  const username = u.username?.trim();
  if (username) return username;
  const local = u.email.split('@')[0]?.trim();
  return local || u.email;
}

/** "Hi, Ana!" */
export const greeting = (u: { first_name?: string | null; username?: string | null; email: string }): string => `Hi, ${greetingName(u)}!`;

/** At least 8 characters with a letter and a digit; not the email or username. */
export function checkPassword(value: string, who: { email?: string; username?: string | null } = {}): string | null {
  if (value.length < PASSWORD_MIN) return `At least ${PASSWORD_MIN} characters`;
  if (value.length > PASSWORD_MAX) return `At most ${PASSWORD_MAX} characters`;
  if (!isSafeText(value) || CONTROL_RE.test(value)) return 'Use letters, digits, spaces or symbols only';
  if (!/[A-Za-z]/.test(value) || !/[0-9]/.test(value)) return 'Use at least one letter and one digit';
  const lower = value.toLowerCase();
  if ((who.email && lower === normalizeEmail(who.email)) || (who.username && lower === normalizeUsername(who.username))) {
    return 'Must not be your email or username';
  }
  return null;
}

/** 6 digits, and not one anyone would guess first (111111, 123456, 654321). */
export function checkPin(value: string): string | null {
  if (!PIN_RE.test(value)) return `Exactly ${PIN_LENGTH} digits`;
  if (/^(\d)\1{5}$/.test(value)) return 'Too easy to guess: not all the same digit';
  const digits = [...value].map(Number);
  const step = digits[1]! - digits[0]!;
  if ((step === 1 || step === -1) && digits.every((d, i) => i === 0 || d - digits[i - 1]! === step)) {
    return 'Too easy to guess: not a run like 123456';
  }
  return null;
}

export function checkCode(value: string): string | null {
  return CODE_RE.test(value.trim()) ? null : `The code is ${CODE_LENGTH} digits`;
}

function checkName(value: string, label: string, required: boolean): string | null {
  const v = value.trim();
  if (!v) return required ? `Enter your ${label}` : null;
  if (v.length > NAME_MAX) return `At most ${NAME_MAX} characters`;
  if (!isSafeText(v) || NOT_IN_NAME_RE.test(v)) return 'Letters, spaces, dots, apostrophes or dashes only';
  if (/^[ .'-]+$/.test(v)) return `Enter your ${label}`;
  return null;
}

function checkSuffix(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.length > SUFFIX_MAX || !SUFFIX_RE.test(v)) return 'Like Jr., Sr., II or III';
  return null;
}

/** A birth date: a real date, from 1900 up to today. */
export function checkBirthDate(value: string, today: string): string | null {
  const v = value.trim();
  if (!v) return 'Enter your birth date';
  if (!isCalendarDate(v)) return 'Use a real date (YYYY-MM-DD)';
  if (v < BIRTH_DATE_MIN) return 'Use a date from 1900 on';
  if (v > today) return 'A birth date cannot be in the future';
  return null;
}

/** Digits with an optional + in front; spaces, dashes and brackets are allowed while typing. */
export function checkMobile(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (!MOBILE_RE.test(v.replace(/[\s()-]/g, ''))) return 'Like 0917 123 4567 or +63 917 123 4567';
  return null;
}

function checkAddress(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.length > ADDRESS_MAX) return `At most ${ADDRESS_MAX} characters`;
  if (!isSafeText(v) || CONTROL_RE.test(v)) return 'Use letters, digits and punctuation on one line';
  return null;
}

/** Full years between a birth date and today ('YYYY-MM-DD' both). */
export function ageOn(birth: string, today: string): number {
  const [by, bm, bd] = birth.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return Math.max(0, age);
}

/** True when what was typed to sign in is an email (it has an @), else a username. */
export const isEmailIdentifier = (identifier: string): boolean => identifier.includes('@');

// ---- personal details and sign-up ----------------------------------------------

export interface ProfileValues {
  username: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  suffix: string | null;
  birth_date: string;
  mobile_number: string | null;
  address: string | null;
}

export interface RegisterValues extends ProfileValues {
  email: string;
  password: string;
}

export const PROFILE_FIELDS = ['username', 'first_name', 'middle_name', 'last_name', 'suffix', 'birth_date', 'mobile_number', 'address'] as const;
export const REGISTER_FIELDS = ['email', 'password', ...PROFILE_FIELDS] as const;

export type ProfileForm = Record<(typeof PROFILE_FIELDS)[number], string>;
export type RegisterForm = Record<(typeof REGISTER_FIELDS)[number], string> & { confirm: string };

export type AccountResult<T> = { ok: true; values: T } | { ok: false; errors: Record<string, string> };

export const emptyProfileForm = (): ProfileForm => ({
  username: '',
  first_name: '',
  middle_name: '',
  last_name: '',
  suffix: '',
  birth_date: '',
  mobile_number: '',
  address: '',
});

export const emptyRegisterForm = (): RegisterForm => ({ ...emptyProfileForm(), email: '', password: '', confirm: '' });

/** A signed-in user's details as a form (for editing them in Settings). */
export function profileToForm(u: Partial<Record<(typeof PROFILE_FIELDS)[number], string | null>>): ProfileForm {
  const f = emptyProfileForm();
  for (const k of PROFILE_FIELDS) f[k] = u[k] ?? '';
  return f;
}

/** Strings only (a JSON body may send anything); a missing optional field counts as empty. */
function str(input: Record<string, unknown>, key: string, errors: Record<string, string>): string {
  const v = input[key];
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') {
    errors[key] = 'Must be text';
    return '';
  }
  return v;
}

const orNull = (v: string): string | null => (v.trim() ? v.trim() : null);

/** Checks personal details (also used inside registerValues). `today` is the user's own date. */
export function profileValues(input: Record<string, unknown>, today: string): AccountResult<ProfileValues> {
  const errors: Record<string, string> = {};
  const get = (k: string) => str(input, k, errors);
  const username = get('username');
  const first = get('first_name');
  const middle = get('middle_name');
  const last = get('last_name');
  const suffix = get('suffix');
  const birth = get('birth_date');
  const mobile = get('mobile_number');
  const address = get('address');
  const set = (k: string, e: string | null) => {
    if (e && !errors[k]) errors[k] = e;
  };
  if (username.trim()) set('username', checkUsername(username));
  set('first_name', checkName(first, 'first name', true));
  set('middle_name', checkName(middle, 'middle name', false));
  set('last_name', checkName(last, 'last name', true));
  set('suffix', checkSuffix(suffix));
  set('birth_date', checkBirthDate(birth, today));
  set('mobile_number', checkMobile(mobile));
  set('address', checkAddress(address));
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    values: {
      username: username.trim() ? normalizeUsername(username) : null,
      first_name: first.trim().replace(/\s+/g, ' '),
      middle_name: orNull(middle.replace(/\s+/g, ' ')),
      last_name: last.trim().replace(/\s+/g, ' '),
      suffix: orNull(suffix.replace(/\s+/g, ' ')),
      birth_date: birth.trim(),
      mobile_number: orNull(mobile.replace(/\s+/g, ' ')),
      address: orNull(address.replace(/\s+/g, ' ')),
    },
  };
}

/**
 * Checks a sign-up. The forms also send `confirm` (the password typed again);
 * the API's body has no `confirm`, so it is only compared when present.
 */
export function registerValues(input: Record<string, unknown>, today: string): AccountResult<RegisterValues> {
  const errors: Record<string, string> = {};
  const email = str(input, 'email', errors);
  const password = str(input, 'password', errors);
  const profile = profileValues(input, today);
  if (!profile.ok) Object.assign(errors, profile.errors);
  const emailError = checkEmail(email);
  if (emailError && !errors.email) errors.email = emailError;
  const username = typeof input.username === 'string' ? input.username : '';
  const pwError = checkPassword(password, { email, username });
  if (pwError && !errors.password) errors.password = pwError;
  if ('confirm' in input && input.confirm !== password && !errors.password) errors.confirm = 'The two passwords are not the same';
  if (!profile.ok || Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, values: { ...profile.values, email: normalizeEmail(email), password } };
}

/** "Juan D. dela Cruz Jr." style full name (first, middle, last, suffix). */
export function fullName(p: { first_name?: string | null; middle_name?: string | null; last_name?: string | null; suffix?: string | null }): string {
  return [p.first_name, p.middle_name, p.last_name, p.suffix].filter((x) => x && x.trim()).join(' ');
}

/** The name the menu shows: first and last name (and suffix). */
export function displayNameOf(p: { first_name: string; last_name: string; suffix?: string | null }): string {
  return [p.first_name, p.last_name, p.suffix].filter((x) => x && x.trim()).join(' ');
}

// ---- what the API sends and takes ------------------------------------------------

/** The signed-in user as the API sends it (GET /api/me, and every sign-in). */
export interface AccountUser {
  id: string;
  email: string;
  display_name: string | null;
  username: string | null;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
  birth_date: string | null;
  mobile_number: string | null;
  address: string | null;
  has_pin: boolean;
  pin_locked: boolean;
}

/** A sign-in that worked: the token and the user. */
export interface SignedIn {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  user: AccountUser;
}

/**
 * The answer to a password reset: signed in, and whether a PIN was removed
 * (a reset always removes the PIN, garp-stage4 S2: a PIN set by someone who
 * knew the old password must not keep working). The apps then offer a new one.
 */
export interface ResetDone extends SignedIn {
  pin_removed: boolean;
}

/** Where a code went: a real email, or the dev outbox folder on the PC (no email server set up, or a made-up address). */
export type Delivery = 'email' | 'outbox';

export interface CodeSent {
  ok: true;
  email: string;
  delivery: Delivery;
}

/** The folder where the API saves the code emails it does not send (apps/api/dev-outbox), as the user sees it in Windows. */
export const CODE_FOLDER = 'apps\\api\\dev-outbox';

/**
 * What the code screens say about where the code went (web and phone, final
 * look 2026-12-26): one short line, always shown, and the code-file details,
 * folded under "Where's my code?". The details stay for the outbox and the
 * unknown case, because without email set up the code is only in that file
 * (and made-up addresses such as demo@nami.local always go there).
 */
export interface CodeHelp {
  line: string;
  /** null: the code was emailed, there is no file to look for */
  where: string | null;
}

export const CODE_HELP_TITLE = "Where's my code?";

export function codeHelp(email: string, delivery: Delivery | null): CodeHelp {
  const file = `Open the newest file in the ${CODE_FOLDER} folder, inside the Nami folder on the computer that runs NAMI: the code is in it.`;
  if (delivery === 'email') {
    return { line: `We emailed a ${CODE_LENGTH}-digit code to ${email}. It works for ${CODE_TTL_MINUTES} minutes; check the spam folder too.`, where: null };
  }
  if (delivery === 'outbox') {
    return {
      line: `Your code for ${email} was saved instead of emailed. See "${CODE_HELP_TITLE}" below.`,
      where: `NAMI saves the code as a file instead of emailing it while email is not set up, and always for made-up addresses such as demo@nami.local. ${file}`,
    };
  }
  return {
    line: `Enter the ${CODE_LENGTH}-digit code we sent to ${email}. No code, or older than ${CODE_TTL_MINUTES} minutes? Send a new one.`,
    where: `Check the spam folder first. While email is not set up, and for made-up addresses such as demo@nami.local, NAMI saves the code as a file instead. ${file}`,
  };
}

/**
 * Signing out asks first (2026-12-26), with the same title on both apps.
 * The web says what signing in again takes; the phone says its data stays.
 */
export const SIGN_OUT_TITLE = 'Sign out of NAMI?';
export const SIGN_OUT_WEB_TEXT = "You'll need your password or PIN to sign in again.";
/** For an account without a working PIN (none set, locked, or not known yet): the password always works. */
export const SIGN_OUT_WEB_TEXT_NO_PIN = "You'll need your password to sign in again.";
export const SIGN_OUT_PHONE_TEXT = 'Your data and any unsynced changes stay on this phone for your next sign-in.';

export type LoginBody = { identifier: string; password: string } | { identifier: string; pin: string };
