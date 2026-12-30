// Starts the API on this PC. Only the user runs this (npm run api).
// Reads apps/api/.env if it exists; every setting has a safe default.
import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { createApp } from './app';
import { AUTH_RATE_LIMIT, fromThisPc, setTrustProxy } from './auth/limit';
import { DevAuth, devSecretFromFile } from './auth/verifier';
import { API_ROOT, ConfigError, loadConfig } from './config';
import { openDatabase, openPostgres } from './db/client';
import { OutboxMailer, RoutingMailer, SmtpMailer, RefusingMailer } from './mail/mailer';
import { readDatasetId } from './sync/devices';

async function main(): Promise<void> {
  const envFile = path.join(API_ROOT, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

  const config = loadConfig();
  setTrustProxy(config.trustProxy);
  // Online (DB_HOST set): the managed PostgreSQL. On the PC: PGlite in apps/api/.data.
  const database = process.env.DB_HOST?.trim()
    ? await openPostgres(process.env)
    : (fs.mkdirSync(config.dataDir, { recursive: true }), await openDatabase(config.dataDir));
  const datasetId = await readDatasetId(database.db);
  const secret = config.devJwtSecret ?? devSecretFromFile(config.dataDir);
  const app = createApp({
    db: database.db,
    auth: new DevAuth(secret, config.tokenTtlDays),
    datasetId,
    minSchemaVersion: config.minSchemaVersion,
    corsOrigins: config.corsOrigins,
    // Online: no outbox files. A made-up address gets "the email could not be sent".
    mailer: new RoutingMailer(
      config.production ? new RefusingMailer() : new OutboxMailer(config.outboxDir),
      config.smtp ? new SmtpMailer(config.smtp) : null,
    ),
    // Never from the settings (garp-stage4 S4): the dev sign-in is for the tests only.
    devLoginEnabled: config.devLoginEnabled,
    authRateLimit: AUTH_RATE_LIMIT,
    // The PC itself (loopback, no proxy, no other site in its browser) gets a larger per-email code window
    // (garp-stage4 RS1). These accounts never run hosted: config.ts allows them only in development or test.
    // Online there is no "this PC": every caller gets the normal per-email code window.
    webDir: process.env.WEB_DIST_DIR?.trim() || undefined,
    isThisPc: config.production ? () => false : (c) => fromThisPc(c, config.corsOrigins),
  });

  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    console.log(`Nami API on http://${config.host}:${info.port}  (data: ${config.dataDir})`);
    console.log('Check it: open /health in a browser. Stop it: Ctrl+C.');
    console.log(
      config.smtp
        ? `Email: sent through ${config.smtp.host}; made-up addresses (like demo@nami.local) go to ${config.outboxDir}`
        : `Email: no SMTP settings, so sign-up and reset codes are written to ${config.outboxDir}`,
    );
    if (config.devLoginNote) console.log(config.devLoginNote);
  });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => {
      void database.close().then(() => process.exit(0));
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) console.error(`Nami API settings problem: ${err.message}`);
  else console.error('Nami API could not start:', err);
  process.exit(1);
});
