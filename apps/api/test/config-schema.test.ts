// Settings, and the server schema against the shared contract.
import path from 'node:path';
import * as shared from '@nami/shared';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { API_ROOT, ConfigError, loadConfig } from '../src/config';
import * as schema from '../src/db/schema';

describe('loadConfig', () => {
  it('has safe local defaults when nothing is set', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      host: '127.0.0.1',
      port: 8787,
      authMode: 'dev',
      devJwtSecret: null,
      // Stage 5: the floor (older apps would ignore transaction costs; 4 since 2026-12-28: titles and items).
      minSchemaVersion: 4,
      nodeEnv: 'development',
    });
    expect(c.dataDir).toBe(path.resolve(API_ROOT, '.data/pglite'));
    expect(c.corsOrigins).toContain('http://localhost:5173');
  });

  it('reads the settings', () => {
    const c = loadConfig({
      HOST: '0.0.0.0',
      DEV_LOGIN_CODE: 'open-sesame-42',
      PORT: '9000',
      PGLITE_DATA_DIR: './other',
      CORS_ORIGINS: 'http://a.test, http://b.test',
    });
    // garp-stage4 S4: the settings never turn the dev sign-in on; a leftover code only gets a note.
    expect(c).toMatchObject({ host: '0.0.0.0', port: 9000, corsOrigins: ['http://a.test', 'http://b.test'], devLoginEnabled: false });
    expect(c.devLoginNote).toMatch(/DEV_LOGIN_CODE is no longer used/);
    expect(c.dataDir).toBe(path.resolve(API_ROOT, 'other'));
    expect(c.outboxDir).toBe(path.resolve(API_ROOT, 'dev-outbox'));
    expect(c.smtp).toBeNull();
  });

  it('fails fast on bad values', () => {
    expect(() => loadConfig({ PORT: 'eighty' })).toThrow(ConfigError);
    expect(() => loadConfig({ PORT: '70000' })).toThrow(ConfigError);
    expect(() => loadConfig({ AUTH_MODE: 'supabase' })).toThrow(/not available in v1/);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DEV_JWT_SECRET is required/);
    expect(
      loadConfig({
        NODE_ENV: 'production',
        DEV_JWT_SECRET: 'x'.repeat(40),
        SMTP_HOST: 'smtp.example.com',
        MAIL_FROM: 'Nami <app@example.com>',
        CORS_ORIGINS: 'https://nami.example.com',
        DB_HOST: 'db.example.com',
      }).production,
    ).toBe(true);
    expect(() => loadConfig({ DEV_JWT_SECRET: 'short' })).toThrow(/at least 32/);
  });

  it('N4: dev sign-in only with NODE_ENV development or test, in any letter case', () => {
    for (const bad of ['Production', 'prod', 'PRODUCTION', 'staging']) expect(() => loadConfig({ NODE_ENV: bad })).toThrow(ConfigError);
    expect(loadConfig({ NODE_ENV: 'TEST' }).nodeEnv).toBe('TEST');
    expect(loadConfig({ NODE_ENV: 'Development' }).nodeEnv).toBe('Development');
  });

  it('garp-stage4 S4: no setting turns the dev sign-in on (more in review-stage4.test.ts)', () => {
    expect(loadConfig({})).toMatchObject({ devLoginEnabled: false, devLoginNote: null });
    expect(loadConfig({ HOST: '127.0.0.1', DEV_LOGIN_CODE: 'long-enough' })).toMatchObject({ devLoginEnabled: false });
    expect(() => loadConfig({ DEV_LOGIN_CODE: 'short' })).not.toThrow();
  });

  it('stage 4 part B: email settings (README, "Email setup at home")', () => {
    const gmail = { SMTP_HOST: 'smtp.gmail.com', SMTP_USER: 'yourapp@gmail.com', SMTP_PASS: 'app password here', MAIL_FROM: 'Nami <yourapp@gmail.com>' };
    expect(loadConfig(gmail).smtp).toEqual({
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      user: 'yourapp@gmail.com',
      pass: 'app password here',
      from: 'Nami <yourapp@gmail.com>',
    });
    expect(loadConfig({ ...gmail, SMTP_SECURE: 'true' }).smtp).toMatchObject({ port: 465, secure: true });
    expect(loadConfig({ ...gmail, SMTP_PORT: '2525', MAIL_FROM: 'yourapp@gmail.com' }).smtp).toMatchObject({ port: 2525, from: 'yourapp@gmail.com' });
    expect(loadConfig({ DEV_OUTBOX_DIR: './mail-test' }).outboxDir).toBe(path.resolve(API_ROOT, 'mail-test'));
    expect(() => loadConfig({ SMTP_USER: 'x@y.z', SMTP_PASS: 'p' })).toThrow(/SMTP_HOST is empty/);
    expect(() => loadConfig({ ...gmail, MAIL_FROM: '' })).toThrow(/MAIL_FROM/);
    expect(() => loadConfig({ ...gmail, MAIL_FROM: 'Nami' })).toThrow(/MAIL_FROM/);
    expect(() => loadConfig({ ...gmail, MAIL_FROM: 'a@b.c\nBcc: x@y.z' })).toThrow(/MAIL_FROM/);
    expect(() => loadConfig({ ...gmail, SMTP_PASS: '' })).toThrow(/both SMTP_USER and SMTP_PASS/);
    expect(() => loadConfig({ ...gmail, SMTP_SECURE: 'yes' })).toThrow(/true or false/);
    expect(() => loadConfig({ ...gmail, SMTP_HOST: 'smtp.gmail.com/x' })).toThrow(/host name/);
  });
});

describe('server schema matches the shared contract', () => {
  it('every synced table has exactly the contract fields plus the server columns', () => {
    for (const entity of shared.ENTITIES) {
      const cols = Object.keys(getTableColumns(schema.SYNCED_TABLES[entity])).sort();
      expect(cols, entity).toEqual(
        [...shared.ROW_FIELDS[entity], 'server_seq', 'server_updated_at', 'last_device_id'].sort(),
      );
    }
  });

  it('the kind lists are the same', () => {
    expect(schema.WALLET_KINDS).toEqual(shared.WALLET_KINDS);
    expect(schema.ACCOUNT_NUMBER_MAX).toBe(shared.ACCOUNT_NUMBER_MAX);
    // Stage 4 part B: the username rule in the database CHECK is the shared one.
    expect(schema.USERNAME_MIN).toBe(shared.USERNAME_MIN);
    expect(schema.USERNAME_MAX).toBe(shared.USERNAME_MAX);
    const re = new RegExp(schema.USERNAME_PATTERN);
    for (const u of ['abc', 'juan.dc', 'a-b_c9', 'nami2026']) expect([re.test(u), shared.checkUsername(u)], u).toEqual([true, null]);
    for (const u of ['.abc', 'abc.', 'ab c', 'Abc', 'a@b']) expect(re.test(u) && shared.checkUsername(u) === null, u).toBe(false);
    expect(schema.CATEGORY_KINDS).toEqual(shared.CATEGORY_KINDS);
    expect(schema.TRANSACTION_KINDS).toEqual(shared.TRANSACTION_KINDS);
    // 2026-12-28: the title and items CHECKs use the shared limits.
    expect(schema.TITLE_MAX).toBe(shared.TITLE_MAX);
    expect(schema.MAX_ITEMS).toBe(shared.MAX_ITEMS);
    expect(schema.STASH_MOVEMENT_KINDS).toEqual(shared.STASH_MOVEMENT_KINDS);
    expect(schema.LOAN_DIRECTIONS).toEqual(shared.LOAN_DIRECTIONS);
    expect(schema.LOAN_ENTRY_KINDS).toEqual(shared.LOAN_ENTRY_KINDS);
    expect(schema.SPENDING_PERIODS).toEqual(shared.SPENDING_PERIODS);
    expect(schema.PLATFORMS).toEqual(shared.PLATFORMS);
  });
});
