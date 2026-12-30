// Reads and checks the API's settings. Every setting has a safe local default,
// so the API runs without any .env file. Fails fast on bad values.
import { OLDEST_SAFE_SCHEMA_VERSION } from '@nami/shared';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SmtpSettings } from './mail/mailer';

/** The apps/api folder (relative paths in settings are resolved from here). */
export const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export type AuthMode = 'dev';

export interface Config {
  host: string;
  port: number;
  /** PGlite data folder (absolute path). */
  dataDir: string;
  authMode: AuthMode;
  /** null: the server keeps a random secret in a file inside the data folder. */
  devJwtSecret: string | null;
  tokenTtlDays: number;
  corsOrigins: string[];
  minSchemaVersion: number;
  nodeEnv: string;
  production: boolean;
  /**
   * The dev sign-in (no password) is never turned on by the settings
   * (garp-stage4 S4): only the tests turn it on, by passing the flag to
   * createApp. Everyone else signs in with a password or PIN.
   */
  devLoginEnabled: false;
  /** A leftover DEV_LOGIN_CODE line: printed at start (it is no longer used), else null. */
  devLoginNote: string | null;
  /** Real email when SMTP_HOST is set (README, "Email setup at home"); null: the dev outbox only. */
  smtp: SmtpSettings | null;
  /** Where emails are written when they are not sent (absolute path). */
  outboxDir: string;
  trustProxy: boolean;
}

export class ConfigError extends Error {}

function int(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ConfigError(`${name} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';

  const authMode = env.AUTH_MODE?.trim() || 'dev';
  if (authMode !== 'dev') {
    throw new ConfigError(
      `AUTH_MODE=${authMode} is not available in v1 (only "dev"; Supabase sign-in comes with the Supabase move)`,
    );
  }
  // garp-stage1 N4: only these, in any letter case ("prod" still does not slip through).
  const envName = nodeEnv.toLowerCase();
  const production = envName === 'production';
  if (!['development', 'test', 'production'].includes(envName)) {
    throw new ConfigError(`NODE_ENV must be development, test or production (not ${nodeEnv})`);
  }

  const secret = env.DEV_JWT_SECRET?.trim() || null;
  if (secret !== null && secret.length < 32) {
    throw new ConfigError('DEV_JWT_SECRET must be at least 32 characters (or leave it empty)');
  }

  const dataDirRaw = env.PGLITE_DATA_DIR?.trim() || './.data/pglite';
  const corsOrigins = (env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // Online (NODE_ENV=production): nothing may fall back to the PC-only defaults.
  if (production) {
    if (secret === null) throw new ConfigError('DEV_JWT_SECRET is required with NODE_ENV=production (at least 32 characters)');
    if (!env.SMTP_HOST?.trim()) throw new ConfigError('SMTP_HOST and the other SMTP settings are required with NODE_ENV=production');
    if (corsOrigins.length === 0 || corsOrigins.some((o) => !o.startsWith('https://'))) {
      throw new ConfigError('CORS_ORIGINS must list only https:// addresses with NODE_ENV=production');
    }
    if (!env.DB_HOST?.trim()) throw new ConfigError('DB_HOST is required with NODE_ENV=production');
  }
  // Everyone signs in with a password or PIN (stage 4 part B). DEV_LOGIN_CODE
  // no longer turns anything on (garp-stage4 S4); a leftover line from the
  // stage 3 Wi-Fi steps only gets a note, so the API still starts.
  const host = env.HOST?.trim() || '127.0.0.1';
  const devLoginNote = env.DEV_LOGIN_CODE?.trim()
    ? 'DEV_LOGIN_CODE is no longer used: the sign-in without a password is only for the tests now. You may delete that line from apps/api/.env.'
    : null;

  return {
    host,
    port: int(env, 'PORT', 8787, 1, 65535),
    dataDir: path.resolve(API_ROOT, dataDirRaw),
    authMode: 'dev',
    devJwtSecret: secret,
    tokenTtlDays: int(env, 'TOKEN_TTL_DAYS', 30, 1, 365),
    corsOrigins,
    // Stage 5: never below OLDEST_SAFE_SCHEMA_VERSION (4 since 2026-12-28), even
    // when an older .env still says MIN_SCHEMA_VERSION=1 or 3: older apps would
    // ignore costs (below 3) or titles and items (below 4).
    minSchemaVersion: Math.max(int(env, 'MIN_SCHEMA_VERSION', OLDEST_SAFE_SCHEMA_VERSION, 0, 1000), OLDEST_SAFE_SCHEMA_VERSION),
    nodeEnv,
    production,
    devLoginEnabled: false,
    devLoginNote,
    smtp: smtpSettings(env),
    outboxDir: path.resolve(API_ROOT, env.DEV_OUTBOX_DIR?.trim() || './dev-outbox'),
    trustProxy: env.TRUST_PROXY?.trim().toLowerCase() === 'true',
  };
}

/**
 * Email settings (README, "Email setup at home"). All empty: no email is
 * sent, codes go to the dev outbox. With SMTP_HOST set, the rest is checked here
 * so a typo stops the API at start instead of failing at the first sign-up.
 */
function smtpSettings(env: NodeJS.ProcessEnv): SmtpSettings | null {
  const host = env.SMTP_HOST?.trim() || null;
  const user = env.SMTP_USER?.trim() || null;
  const pass = env.SMTP_PASS ?? '';
  const from = env.MAIL_FROM?.trim() || null;
  if (!host) {
    if (user || pass || from || env.SMTP_PORT?.trim() || env.SMTP_SECURE?.trim()) {
      throw new ConfigError('SMTP settings are set but SMTP_HOST is empty: set SMTP_HOST (or clear the other SMTP settings to use the dev outbox)');
    }
    return null;
  }
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new ConfigError('SMTP_HOST must be a host name like smtp.gmail.com');
  const secureText = (env.SMTP_SECURE?.trim() || 'false').toLowerCase();
  if (secureText !== 'true' && secureText !== 'false') throw new ConfigError('SMTP_SECURE must be true or false');
  const secure = secureText === 'true';
  // "yourapp@gmail.com" or "Nami <yourapp@gmail.com>", on one line.
  if (!from || /[\r\n]/.test(from) || !/^(?:[^<>@]*<)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(from)) {
    throw new ConfigError('MAIL_FROM must be the sender, like Nami <yourapp@gmail.com>');
  }
  if ((user === null) !== (pass === '')) throw new ConfigError('Set both SMTP_USER and SMTP_PASS, or neither');
  return { host, port: int(env, 'SMTP_PORT', secure ? 465 : 587, 1, 65535), secure, user, pass: user ? pass : null, from };
}
