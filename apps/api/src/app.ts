// The Hono app. Tests call it in-process with app.request(); server.ts puts it
// on a port when the user starts the API.
import { serveStatic } from '@hono/node-server/serve-static';
import { createHash, timingSafeEqual } from 'node:crypto';
import { OLDEST_SAFE_SCHEMA_VERSION, SAFE_TEXT_MESSAGE, SCHEMA_VERSION, isSafeText, normalizeEmail } from '@nami/shared';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { rateLimit, type RateLimit } from './auth/limit';
import type { DevAuth } from './auth/verifier';
import { ensureDevUser, loadUser, toAccountUser } from './auth/users';
import type { Db } from './db/client';
import { ApiError, badRequest, readJson } from './errors';
import type { Mailer } from './mail/mailer';
import { accountRoutes, authRoutes } from './routes/auth';
import { readRoutes } from './routes/read';
import { handlePull } from './sync/pull';
import { handlePush } from './sync/push';

export type AppEnv = { Variables: { userId: string } };

export interface AppDeps {
  db: Db;
  auth: DevAuth;
  datasetId: string;
  minSchemaVersion: number;
  corsOrigins: string[];
  /** Sign-up and reset codes go out through this (the dev outbox, or SMTP). */
  mailer: Mailer;
  /** The clock for codes and locks (tests move it); default: the real one. */
  now?: () => Date;
  /**
   * The dev sign-in (no password): for the tests only. Off by default, and
   * the settings never turn it on (config.ts, garp-stage4 S4).
   */
  devLoginEnabled?: boolean;
  /** Tests only: when set, POST /auth/dev-login also needs this code. */
  devLoginCode?: string | null;
  /** Requests per device on /auth (garp-stage4 N3); server.ts sets it, most tests leave it off. */
  authRateLimit?: RateLimit | null;
  /**
   * Whether a request comes from the PC that runs the API (garp-stage4 RS1):
   * there, the per-email wrong-code window for sign-up and reset codes is
   * twice as large. server.ts passes fromThisPc (auth/limit.ts); the tests
   * pass their own. Not set: every caller counts as another device, and the
   * answers do not mention the PC (for example behind a proxy).
   */
  webDir?: string;
  isThisPc?: (c: Context) => boolean;
}

const DevLoginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .max(254)
      .regex(/^[^\s@]+@[^\s@]+$/, { message: 'must look like an email address' })
      .refine(isSafeText, { message: SAFE_TEXT_MESSAGE }),
    display_name: z.string().trim().min(1).max(100).refine(isSafeText, { message: SAFE_TEXT_MESSAGE }).nullable().optional(),
    code: z.string().trim().max(200).optional(),
  })
  .strict();

/** Compares two codes in constant time (hashes first, so the lengths match). */
function sameCode(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export function createApp(deps: AppDeps) {
  const { db, auth } = deps;
  const app = new Hono<AppEnv>();
  const syncOpts = { datasetId: deps.datasetId, minSchemaVersion: deps.minSchemaVersion };
  const accounts = { db, auth, mailer: deps.mailer, now: deps.now ?? (() => new Date()) };
  const devLoginOn = deps.devLoginEnabled === true;

  // A browser always sends Origin on a cross-site request, and a page cannot
  // change it. A page of a site not in the CORS list (for example one open in
  // the PC's browser) is refused before anything else: it can send no POST,
  // read no answer, and use no share of the /auth limit of the PC's address
  // (garp-stage4 RN2). Plain loads such as an image carry no Origin; they get
  // through unreadable, and the /auth limit counts POSTs only (below). The
  // phone app and command-line tools send no Origin. Nothing a page of
  // another site could use before is lost: CORS hid every answer from it.
  app.use('*', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin !== undefined && !deps.corsOrigins.includes(origin)) {
      throw new ApiError(403, 'forbidden_origin', 'Web pages of this site may not use the Nami API.');
    }
    await next();
  });
  app.use(
    '*',
    cors({
      origin: deps.corsOrigins,
      allowHeaders: ['Authorization', 'Content-Type'],
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      maxAge: 600,
    }),
  );
  // 1 MiB per request. Since transactions have items, 100 changes can weigh
  // more than that, so the phone also keeps each push under about 512 KB of
  // JSON (PUSH_BYTE_BUDGET in apps/mobile/src/sync/push.ts; the first change
  // always goes, and one change is at most about 80 KB). The web sends a
  // single row per save, and its bulk deletes, moves and restores carry no
  // items, so its parts stay far below the limit.
  app.use(
    '*',
    bodyLimit({
      maxSize: 1024 * 1024,
      onError: (c) => c.json({ error: 'too_large', message: 'The request is too large.' }, 413),
    }),
  );

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json(err.body(), err.status);
    console.error('[nami-api] unexpected error:', err);
    return c.json({ error: 'internal', message: 'Something went wrong on the server.' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found', message: 'No such endpoint.' }, 404));

  // A limit per device on every /auth call (each can cost a password hash or an email).
  // POST only: every /auth endpoint is a POST, and every POST from a browser
  // carries an Origin (checked above). A plain GET, such as an image a web
  // page loads from the API's address, carries none, so it must not count
  // against the PC's shared limit (garp-stage4 RN2).
  if (deps.authRateLimit) {
    const limit = rateLimit(deps.authRateLimit, accounts.now);
    app.use('/auth/*', (c, next) => (c.req.method === 'POST' ? limit(c, next) : next()));
  }

  // No sign-in needed.
  app.get('/health', (c) =>
    c.json({
      ok: true,
      dataset_id: deps.datasetId,
      schema_version: SCHEMA_VERSION,
      min_schema_version: Math.max(deps.minSchemaVersion, OLDEST_SAFE_SCHEMA_VERSION),
      dev_login_code_required: devLoginOn && Boolean(deps.devLoginCode),
    }),
  );

  // Sign up, confirm the email, sign in with a password or PIN, reset (stage 4, part B).
  app.route('/auth', authRoutes(accounts, deps.isThisPc));

  // Dev sign-in (no password): tests only. Neither app shows it, and the
  // settings never turn it on; when it is off the endpoint does not exist.
  app.post('/auth/dev-login', async (c) => {
    if (!devLoginOn) throw new ApiError(404, 'not_found', 'No such endpoint.');
    const parsed = DevLoginSchema.safeParse(await readJson(c.req));
    if (!parsed.success) throw badRequest('Bad sign-in request', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
    if (deps.devLoginCode && !sameCode(parsed.data.code ?? '', deps.devLoginCode)) {
      throw new ApiError(401, 'unauthorized', parsed.data.code ? 'The sign-in code is wrong.' : 'This server needs the sign-in code.');
    }
    const user = await ensureDevUser(db, normalizeEmail(parsed.data.email), parsed.data.display_name ?? null);
    const { token, expiresIn } = await auth.issue(user.id, user.session_version);
    return c.json({ access_token: token, token_type: 'Bearer', expires_in: expiresIn, user: toAccountUser(user) });
  });

  // Everything below needs a valid token for a confirmed user this database
  // knows, issued after the user's last password reset.
  const requireUser = createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const claims = match ? await auth.verify(match[1]!) : null;
    const user = claims ? await loadUser(db, claims.userId) : null;
    if (!claims || !user || !user.email_verified_at || user.session_version !== claims.sessionVersion) {
      throw new ApiError(401, 'unauthorized', 'Please sign in again.');
    }
    c.set('userId', user.id);
    await next();
  });
  app.use('/sync/*', requireUser);
  app.use('/api/*', requireUser);
  app.use('/account/*', requireUser);

  app.post('/sync/push', async (c) => c.json(await handlePush(db, c.var.userId, await readJson(c.req), syncOpts)));
  app.get('/sync/pull', async (c) => c.json(await handlePull(db, c.var.userId, c.req.query() as Record<string, string>, syncOpts)));
  app.route('/api', readRoutes(db, deps.datasetId));
  app.route('/account', accountRoutes(accounts));

  // Online: the web app's built files, at the same address as the API.
  if (deps.webDir) {
    app.use('/*', serveStatic({ root: deps.webDir }));
    app.get('*', serveStatic({ path: `${deps.webDir}/index.html` }));
  }

  return app;
}

export type App = ReturnType<typeof createApp>;
