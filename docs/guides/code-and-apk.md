# Nami online: code changes, GitHub, email and the APK

**First version, written 2026-12-23. Garp has not reviewed it yet.** Read it
as a plan, not as checked steps. You make every change yourself: the office
changed no code.

- "(see Wasmer notes)" marks a step that depends on the host. The answers
  are in `docs/guides/wasmer-notes.md`.
- "(to verify)" marks something I could not confirm from Nami's code.
- File and line numbers are as of 2026-12-23 (stage 5). Check that the
  "before" text matches before you change anything.

Order: part 1 (code), part 2 (test on the PC), part 3 (GitHub), part 4
(email), part 5 (APK), part 6 (first sign-in). Part 3 must come before
part 5, because the cloud build uploads from the git root and leaves out
what `.gitignore` lists.

---

## The risky points first

1. **The database is the biggest change.** The API runs on PGlite only, a
   PostgreSQL that lives in a folder (`apps/api/src/db/client.ts`, line 27).
   There is no PostgreSQL driver, no `DATABASE_URL` setting and no switch
   in the code. The Wasmer notes say not to use PGlite on Wasmer volumes.
   Use Wasmer's managed PostgreSQL instead: it gives `DB_HOST`, `DB_PORT`,
   `DB_NAME`, `DB_USERNAME` and `DB_PASSWORD` (no URL), its port is not
   5432, and it needs TLS with Wasmer's own certificate authority. Step 1.6
   adds a new package and a second database path. This is the riskiest
   step (to verify).
2. **One running copy only.** The `/auth` request limit
   (`apps/api/src/auth/limit.ts`) is kept in memory, per process. With two
   copies running, each one has its own limit.
3. **Behind the host's proxy, everyone looks like one caller.** The limit
   counts per socket address (`limit.ts`, lines 25-27). Behind a proxy,
   that is the proxy's address, so one person can use up the sign-in limit
   for everyone (60 requests in 10 minutes). Step 1.3 fixes this, but only
   if you know exactly which header the host's proxy sets (see Wasmer
   notes).
4. **Real money data on the internet.** Online, Nami's own accounts
   protect it: the email code, then a password or PIN. Use a long, unique
   password, and keep `DEV_JWT_SECRET` and `SMTP_PASS` only in the host's
   settings.
5. **The APK's signing key.** An APK built in Expo's cloud is signed with
   another key than an APK you built at home. Android refuses to install
   one over the other (step 5.8).
6. **Wasmer runs Node on QuickJS, not V8 (beta, Node 24.x only).** Some
   modules may not work there. Most likely to trip, from
   `apps/api/package.json` (unverified guesses):
   - `scrypt` in `node:crypto`, for passwords and PINs (`auth/passwords.ts`);
   - `nodemailer`, which uses network and TLS sockets;
   - the new `postgres` driver (step 1.6), also sockets and TLS;
   - `jose`, for sign-in tokens (Web Crypto);
   - `@hono/node-server`;
   - `tsx`, the start command.

   **If the API will not start on Wasmer,** move to another host. Mosa's
   unverified guess is Render, with Neon for PostgreSQL. Parts 1 to 6 stay
   the same, apart from the settings names in step 1.6.

---

## 1. Make the API run online (your code changes)

- [ ] **1.1 Let the API start with `NODE_ENV=production`, with hard checks.**
  File `apps/api/src/config.ts`.

  Why: today the API refuses to start in production (lines 60-63). That
  lock protects things meant only for the PC: the secret kept in a file in
  `.data`, the dev outbox, and the PC's larger code window. The change
  allows production only when the secret, the email account and https
  addresses are set. The dev sign-in stays impossible: `devLoginEnabled`
  is always `false` (line 96), and only the tests turn it on.

  Before (lines 60-63):

  ```ts
  // garp-stage1 N4: only these, in any letter case ("Production" or "prod" no longer slip through).
  if (!['development', 'test'].includes(nodeEnv.toLowerCase())) {
    throw new ConfigError(`AUTH_MODE=dev runs only with NODE_ENV development or test; it must never run with NODE_ENV=${nodeEnv}`);
  }
  ```

  After:

  ```ts
  // garp-stage1 N4: only these, in any letter case ("prod" still does not slip through).
  const envName = nodeEnv.toLowerCase();
  const production = envName === 'production';
  if (!['development', 'test', 'production'].includes(envName)) {
    throw new ConfigError(`NODE_ENV must be development, test or production (not ${nodeEnv})`);
  }
  ```

  Then add these lines right after the `corsOrigins` lines (after line 74,
  where `secret` and `corsOrigins` both exist):

  ```ts
  // Online (NODE_ENV=production): nothing may fall back to the PC-only defaults.
  if (production) {
    if (secret === null) throw new ConfigError('DEV_JWT_SECRET is required with NODE_ENV=production (at least 32 characters)');
    if (!env.SMTP_HOST?.trim()) throw new ConfigError('SMTP_HOST and the other SMTP settings are required with NODE_ENV=production');
    if (corsOrigins.length === 0 || corsOrigins.some((o) => !o.startsWith('https://'))) {
      throw new ConfigError('CORS_ORIGINS must list only https:// addresses with NODE_ENV=production');
    }
  }
  ```

  Then make two more changes:
  - In `interface Config` (after line 24, `nodeEnv: string;`), add
    `production: boolean;`.
  - In the `return { ... }` (after line 95, `nodeEnv,`), add `production,`.

  **The test that must change:** `apps/api/test/config-schema.test.ts`,
  line 45, expects production to be refused. Replace it with two checks:

  ```ts
  expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DEV_JWT_SECRET is required/);
  expect(
    loadConfig({
      NODE_ENV: 'production',
      DEV_JWT_SECRET: 'x'.repeat(40),
      SMTP_HOST: 'smtp.example.com',
      MAIL_FROM: 'Nami <app@example.com>',
      CORS_ORIGINS: 'https://nami.example.com',
    }).production,
  ).toBe(true);
  ```

  (to verify: `MAIL_FROM` may be required when `SMTP_HOST` is set; see
  `smtpSettings` in the same file, lines 104-128.)

- [ ] **1.2 Turn off the PC-only parts online.**
  File `apps/api/src/server.ts`.

  - **The PC's larger code window.** Line 35:

    ```ts
    isThisPc: (c) => fromThisPc(c, config.corsOrigins),
    ```

    becomes:

    ```ts
    // Online there is no "this PC": every caller gets the normal per-email code window.
    isThisPc: config.production ? () => false : (c) => fromThisPc(c, config.corsOrigins),
    ```

    Why: behind a proxy on the same machine, every caller could look like
    the PC (comment in `limit.ts`, lines 62-63). `fromThisPc` already
    answers false when a proxy header is present, but online it should not
    depend on that.

  - **The dev outbox.** Line 29 sends made-up addresses (such as
    `demo@nami.local`) to files in `dev-outbox`. Online, nobody can read
    those files, so refuse them instead. Change:

    ```ts
    mailer: new RoutingMailer(new OutboxMailer(config.outboxDir), config.smtp ? new SmtpMailer(config.smtp) : null),
    ```

    to:

    ```ts
    // Online: no outbox files. A made-up address gets "the email could not be sent".
    mailer: new RoutingMailer(
      config.production ? new RefusingMailer() : new OutboxMailer(config.outboxDir),
      config.smtp ? new SmtpMailer(config.smtp) : null,
    ),
    ```

    Then add the new `RefusingMailer` to `apps/api/src/mail/mailer.ts`,
    next to `OutboxMailer`, and import it in `server.ts`:

    ```ts
    /** Online (production): made-up addresses get no email and no outbox file. */
    export class RefusingMailer implements Mailer {
      send(): Promise<Delivery> {
        return Promise.reject(new Error('made-up addresses get no email online'));
      }
    }
    ```

    (to verify: give it every method that the `Mailer` interface in
    `mailer.ts` asks for. Also check that a failed send shows "the email
    could not be sent", as the README says for SMTP errors.)

  - **The secret.** Line 22 takes `DEV_JWT_SECRET` first and only falls back
    to the file in `.data`. With step 1.1 the setting is always there
    online, so this line needs no change.

- [ ] **1.3 Count the `/auth` limit per real caller behind the host's proxy.**
  File `apps/api/src/auth/limit.ts`, lines 24-27 (`clientAddress`).

  Why: see risky point 3. Trust the forwarded address only when you
  switch it on, and only the entry that the host's own proxy adds (the
  last one). A caller can fake the earlier entries.

  Before:

  ```ts
  /** The caller's address on the Node server; "local" inside the tests. */
  function clientAddress(c: Context): string {
    return socketAddress(c) ?? 'local';
  }
  ```

  After:

  ```ts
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
  ```

  Then make two more changes:
  - In `config.ts`, add `trustProxy: boolean;` to `Config`, and
    `trustProxy: env.TRUST_PROXY?.trim().toLowerCase() === 'true',` to the
    `return`.
  - In `server.ts`, after `const config = loadConfig();` (line 18), add
    `setTrustProxy(config.trustProxy);`, and import `setTrustProxy` from
    `./auth/limit`.

  Set `TRUST_PROXY=true` only if the host's proxy always sets
  `X-Forwarded-For` and nobody can reach the API without going through
  it (see Wasmer notes). If the host uses a different header, read that
  header instead. With the wrong header, anyone can pick their own
  address and get around the limit.

- [ ] **1.4 CORS for the hosted address, and the web app.**
  The API refuses every web page whose `Origin` is not in `CORS_ORIGINS`
  (`apps/api/src/app.ts`, lines 87-92). Online, set the host setting
  `CORS_ORIGINS` to the web app's https address, for example
  `https://<your-app-address>` (no slash at the end). No code change.

  The web app has the API address built in when it is built
  (`apps/web/src/config.ts`, line 3: `VITE_API_URL`, default
  `http://127.0.0.1:8787`). Build it with the online address:

  ```powershell
  $env:VITE_API_URL = 'https://<your-app-address>'
  npm run web:build
  ```

  Never put a secret in a `VITE_` setting: it is built into the page.

  Then put the web app online. On Wasmer's free plan you get one app, so
  use (b):

  - **(a) A separate static host** for `apps/web/dist`: no code change. Put
    that host's https address in `CORS_ORIGINS`. This needs a second app
    or host.
  - **(b) The API serves `apps/web/dist` itself** (one address, needed on
    Wasmer's free plan). At the end
    of `createApp` in `app.ts`, just before `return app;` (line 179), add
    the lines below, plus `webDir?: string;` in `AppDeps` (line 23):

    ```ts
    // Online, option (b): the web app's built files, at the same address as the API.
    if (deps.webDir) {
      app.use('/*', serveStatic({ root: deps.webDir }));
      app.get('*', serveStatic({ path: `${deps.webDir}/index.html` }));
    }
    ```

    Import it with `import { serveStatic } from '@hono/node-server/serve-static';`
    (the package is already installed). In `server.ts`, pass
    `webDir: process.env.WEB_DIST_DIR?.trim() || undefined`.
    (to verify: whether `root` is read from the working folder, and
    whether the web app's pages work with the `index.html` fallback.) With
    (b), `CORS_ORIGINS` is the API's own https address, and
    `VITE_API_URL` is the same address.

- [ ] **1.5 Migrations on start: nothing to do.**
  `openDatabase` already runs the migrations at every start
  (`db/client.ts`, line 32). They are read from `apps/api/drizzle`, so that
  folder must be on the host too (it is in git, see part 3).

- [ ] **1.6 The database online: Wasmer's managed PostgreSQL (to verify).**
  Why: the code knows only PGlite. Wasmer's PostgreSQL comes as five
  separate settings with TLS, not as one URL (see Wasmer notes). The PC
  keeps PGlite: the new path is used only when `DB_HOST` is set.

  1. **Add a driver.** Move `before=` in `.npmrc` forward first (README,
     "Install"), then run `npm install postgres -w apps/api`.
  2. **In `apps/api/src/db/client.ts`, add after `openDatabase`:**

     ```ts
     import postgres from 'postgres';
     import { drizzle as drizzlePg } from 'drizzle-orm/postgres-js';
     import { migrate as migratePg } from 'drizzle-orm/postgres-js/migrator';

     /** Online: Wasmer's managed PostgreSQL gives five settings (no URL) and needs TLS with its own CA. */
     export async function openPostgres(env: NodeJS.ProcessEnv): Promise<Database> {
       const sql = postgres({
         host: env.DB_HOST,
         port: Number(env.DB_PORT),
         database: env.DB_NAME,
         username: env.DB_USERNAME,
         password: env.DB_PASSWORD,
         ssl: { ca: env.DB_CA_CERT, rejectUnauthorized: true },
         connection: { TimeZone: 'UTC' },
       });
       const db = drizzlePg(sql, { schema });
       await migratePg(db, { migrationsFolder: MIGRATIONS_DIR });
       return { db: db as unknown as Db, close: () => sql.end() };
     }
     ```

     Put the three imports at the top with the others.
     `rejectUnauthorized: true` keeps the certificate check on. Never turn
     it off to "make it work". How Wasmer hands over its CA certificate is
     not known yet; `DB_CA_CERT` is a name I made up (see Wasmer notes).
  3. **The `Db` type.** `as unknown as Db` only quiets the type check. The
     whole API uses `Db` (line 11, `PgliteDatabase`), and the right fix is
     a type both drivers share (to verify). This is why the step is risky.
  4. **Check `db/sqlstate.ts`.** It reads database error codes; check them
     with the new driver.
  5. **In `apps/api/src/server.ts`, lines 19-20:**

     ```ts
     fs.mkdirSync(config.dataDir, { recursive: true });
     const database = await openDatabase(config.dataDir);
     ```

     become:

     ```ts
     // Online (DB_HOST set): the managed PostgreSQL. On the PC: PGlite in apps/api/.data.
     const database = process.env.DB_HOST?.trim()
       ? await openPostgres(process.env)
       : (fs.mkdirSync(config.dataDir, { recursive: true }), await openDatabase(config.dataDir));
     ```

     Import `openPostgres` from `./db/client`.
  6. **In step 1.1's production block,** add
     `if (!env.DB_HOST?.trim()) throw new ConfigError('DB_HOST is required with NODE_ENV=production');`
     so production never falls back to PGlite.

  Do this only with all tests passing again, and ideally after Garp's
  review. The code comment (line 3) planned this driver for "the Supabase
  move" (docs/design/04, section 3).

- [ ] **1.7 How the host starts the API.**
  On the PC, `npm run api` runs `tsx src/server.ts` (apps/api/package.json,
  line 8). The host needs Node, `npm install` and that same start command,
  with the settings below.
  - The API already reads `PORT` from the settings (`config.ts`, line 86;
    default 8787). Wasmer does not document its port, so set `PORT` to
    what the Wasmer notes or the Hono template's `app.yaml` say (to
    verify).
  - `tsx` is a **dev-only** package (`apps/api/package.json`, line 25). A
    host that installs without dev packages has no `tsx`. Either let the
    host install the dev packages too, or move `tsx` from
    `devDependencies` to `dependencies` (to verify against the Hono
    template).

**Host settings (names only; the values go in the host's settings page,
never in git)**

| Setting | What it is for |
|---|---|
| `NODE_ENV` | `production`: switches on the checks from step 1.1 and steps 1.2-1.3 |
| `HOST` | `0.0.0.0`, so the host's proxy can reach the API (see Wasmer notes) |
| `PORT` | The port the host expects (see Wasmer notes) |
| `DEV_JWT_SECRET` | The secret that signs sign-in tokens, at least 32 random characters. If it changes, everyone has to sign in again |
| `CORS_ORIGINS` | The web app's https address (step 1.4) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | The email account for the codes (part 4) |
| `TRUST_PROXY` | New (step 1.3): `true` only if the host's proxy sets `X-Forwarded-For` |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD` | Given by Wasmer's managed PostgreSQL (step 1.6); you don't type them |
| `DB_CA_CERT` | New (step 1.6): Wasmer's CA certificate for the database TLS. How Wasmer provides it is not known yet (see Wasmer notes) |
| `WEB_DIST_DIR` | New (step 1.4 b): where `apps/web/dist` is on the host |
| `TOKEN_TTL_DAYS` | Optional: how long a sign-in lasts (default 30 days) |

Not online: `DEV_OUTBOX_DIR`, `DEV_LOGIN_CODE`. Leave `AUTH_MODE` and
`MIN_SCHEMA_VERSION` unset. `VITE_API_URL` is not a host setting: it goes
in when you build the web app (step 1.4).

---

## 2. Test it on the PC before pushing

- [ ] **2.1 Check the code and run the tests.** In the Nami folder:

  ```powershell
  npm run typecheck
  npm test
  ```

  You should see: no errors from the first, and every test passing from
  the second, including the changed config test (step 1.1).

- [ ] **2.2 A production-like start on the PC.** With step 1.6.6 in place,
  production needs a PostgreSQL, and this PC has none. So run this
  check before you add the line from step 1.6.6, or expect `DB_HOST is
  required ...` as the answer (that also proves the lock). Use a separate
  data folder, so your home data is not touched. These settings last only
  for this PowerShell window:

  ```powershell
  $env:NODE_ENV = 'production'
  $env:DEV_JWT_SECRET = '<at least 32 random characters, only for this test>'
  $env:CORS_ORIGINS = 'https://nami-test.invalid'
  $env:PGLITE_DATA_DIR = './.data/prod-test'
  npm run api
  ```

  The SMTP settings come from your `apps\api\.env` (part 5 of the home
  guide). (to verify: `process.loadEnvFile` in `server.ts`, line 16, does
  not overwrite settings already set in the window.)

  You should see:
  - `Nami API on http://127.0.0.1:8787  (data: ...\apps\api\.data\prod-test)`;
  - a line starting `Email: sent through`.

  Then, in another window, `Invoke-RestMethod http://127.0.0.1:8787/health`
  shows `ok` True. Stop with Ctrl+C.

- [ ] **2.3 Check that the locks hold.** In the same window, run
  `$env:DEV_JWT_SECRET = ''` and then `npm run api`.

  You should see: `Nami API settings problem: DEV_JWT_SECRET is required
  with NODE_ENV=production ...`, and the API does not start.

  Close the window afterwards, so the test settings are gone. You may
  delete `apps\api\.data\prod-test`.

---

## 3. GitHub (a private repository)

- [ ] **3.1 Check `.gitignore`.** Checked on 2026-12-23: it already
  leaves out `node_modules/`, `dist/`, `*.log`, `.env` and `.env.*` (but
  keeps `.env.example`), `apps/api/.data/`, `apps/api/dev-outbox/`,
  `android/`, `ios/`, `.expo/`, `*.keystore` and `*.jks`. Nothing to add.

- [ ] **3.2 Start git in the Nami folder.** If git has never been used on
  this PC, set your name and email first.

  ```powershell
  git config --global user.name "Your Name"
  git config --global user.email "you@example.com"
  git init -b main
  git add .
  git status
  ```

- [ ] **3.3 Check that no secret is staged.**

  ```powershell
  git diff --cached --name-only | Select-String -Pattern '\.env$|\.env\.|\.data/|dev-outbox|node_modules|\.keystore|\.jks|/dist/|/android/'
  ```

  You should see: only `.env.example` lines, or nothing at all. If
  anything else shows, run `git rm --cached <that file>`, fix
  `.gitignore`, and check again.

- [ ] **3.4 The first commit.**

  ```powershell
  git commit -m "Nami v1: first commit"
  ```

- [ ] **3.5 A private repository on GitHub.** On github.com, choose New
  repository, name it (for example `nami`), and select **Private**. Add
  no README, .gitignore or license there. Then:

  ```powershell
  git remote add origin https://github.com/<your-user>/nami.git
  git push -u origin main
  ```

  The first push opens a GitHub sign-in in the browser (to verify on your
  PC).

  **Keep the repository private.** The logo is for personal use only.

---

## 4. Email online

- [ ] **4.1 A mailbox app password.** The same as the README's "Email setup
  at home", step 1: an account just for Nami, with 2-Step Verification on
  and an app password. Never use the account's normal password.
- [ ] **4.2 The six settings, in the host's settings.** Set `SMTP_HOST`,
  `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`,
  with the same meaning as in the README. Use `587` with `false`, or `465`
  with `true`. Wasmer's free plan has no email of its own, so use an
  outside SMTP provider (for example the Gmail app password). Whether
  Wasmer lets the API send on those ports is not documented (to verify).
- [ ] **4.3 Check.** After the start, the host's log shows `Email: sent
  through <your SMTP host>`. With step 1.1, the API does not start without
  `SMTP_HOST`.

---

## 5. The phone APK from Expo's cloud build (EAS)

This needs an Expo account. Expo's servers get the whole Nami folder, not
only `apps/mobile`: everything from the git root (the root `package.json`
and `package-lock.json`, `packages/shared`, `apps/api`, `apps/web`,
`apps/mobile` and `docs`), and build the APK there. `node_modules` is never
uploaded, and `.gitignore` keeps `.env`, `.data`, `dev-outbox`, `android/`
and the keystores out.

- [ ] **5.1 Git first.** Do part 3 first: the Nami folder must be a git
  repository that starts at the Nami folder itself. Check it in the Nami
  folder with `git rev-parse --show-toplevel`: it must print your Nami
  folder (with forward slashes).
  By default EAS uploads your current files, including changes you haven't
  committed and new files git doesn't track yet, and leaves out only what
  `.gitignore` lists. So `.gitignore` keeps `.env`, `.data` and the keys
  out, and you need neither `.easignore` nor `EAS_NO_VCS`. Without git, EAS
  would need `EAS_NO_VCS=1` and an `.easignore` file listing the same
  things as `.gitignore`. To build only your last commit instead, add
  `"requireCommit": true` to the `"cli"` block of `apps/mobile/eas.json`
  (the file from step 5.4).
  Before you download any key (step 5.8), add `credentials.json` to
  `.gitignore`: the download writes the key passwords into that file.
  The full setup (git, the Expo account, `credentials.json`) is in the
  cloud guide, [part 1](apk-cloud-build/guide.md#1-one-time-setup).

- [ ] **5.2 Leave out the plain-http plugin for the online build.** Online,
  the API is https, so the build must not allow plain http
  (`app.json`, line 22: `"plugins": ["./plugins/with-plain-http"]`). Keep
  `app.json` as it is for the home builds, and add a new file
  `apps/mobile/app.config.js`:

  ```js
  // The online build (eas.json, profile "online", NAMI_ONLINE=1) leaves out the
  // plain-http plugin: the online API is https. Home builds keep it.
  module.exports = ({ config }) => ({
    ...config,
    plugins:
      process.env.NAMI_ONLINE === '1'
        ? (config.plugins ?? []).filter((p) => (Array.isArray(p) ? p[0] : p) !== './plugins/with-plain-http')
        : config.plugins,
  });
  ```

  (to verify: run `npx expo config --type public` with `NAMI_ONLINE=1`
  and check that the plugin is gone.)

- [ ] **5.3 The online address in the app (optional code change).** The phone
  app has no built-in address: you type it on the sign-in screen under
  "Server settings", in the "Server address" field. That part is open the
  first time (no address saved yet); the address is saved after the first
  sign-in, and later it is in Settings, "Server address". There is no
  `EXPO_PUBLIC_API_URL` in the code. With no change, type
  `https://<your-app-address>` there at the first sign-in. To fill it in
  for you, change `apps/mobile/src/screens/SignIn.tsx`, line 80 ("Server
  settings" still opens the first time, with the address filled in).

  Before:

  ```tsx
  const [url, setUrl] = useState(app.apiUrl ?? 'http://192.168.');
  ```

  After:

  ```tsx
  const [url, setUrl] = useState(app.apiUrl ?? process.env.EXPO_PUBLIC_API_URL ?? 'http://192.168.');
  ```

  Expo builds `EXPO_PUBLIC_` settings into the app, so never put a secret
  there.

- [ ] **5.4 `apps/mobile/eas.json`, the `online` profile.** If you built
  with the cloud guide, `apps/mobile/eas.json` already exists with its
  `home` profile: don't make a new file. Add only this `online` block inside
  `"build"`, next to `home`, with a comma between the two blocks:

  ```json
  "online": {
    "distribution": "internal",
    "android": { "buildType": "apk" },
    "env": {
      "NAMI_ONLINE": "1",
      "EXPO_PUBLIC_API_URL": "https://<your-app-address>",
      "EXPO_NO_TELEMETRY": "1"
    }
  }
  ```

  Otherwise, make the file new, with the whole content:

  ```json
  {
    "cli": { "appVersionSource": "local" },
    "build": {
      "online": {
        "distribution": "internal",
        "android": { "buildType": "apk" },
        "env": {
          "NAMI_ONLINE": "1",
          "EXPO_PUBLIC_API_URL": "https://<your-app-address>",
          "EXPO_NO_TELEMETRY": "1"
        }
      }
    }
  }
  ```

  `appVersionSource: local` keeps `version` and `versionCode` from
  `app.json`. Raise `android.versionCode` to 3 before this build (README,
  "Update it later"). Since 2026-12-29 it is already 3 (version `0.6.0`:
  the title and items update needs a new APK that installs over the stage 5
  one), so raise it to 4 before this build.
  `apps/mobile/test/polish-phone.test.ts` checks the exact `version` and
  `versionCode`: change them there too, or `npm test` fails.

- [ ] **5.5 The EAS tool and sign-in.** This is the only global install in
  this guide. Install it from your user folder (`cd ~`), not the Nami
  folder: Nami's `.npmrc` has a `before=` date that would hold the tool
  back to an old version. Then go back to the Nami folder with your own
  path (`C:\dev\Nami` below is an example) and open `apps\mobile`.

  ```powershell
  cd ~
  npm install -g eas-cli
  $env:EXPO_NO_TELEMETRY = '1'
  cd "C:\dev\Nami"
  cd apps\mobile
  eas login
  ```

- [ ] **5.6 Build.** In the same window:

  ```powershell
  eas build -p android --profile online
  ```

  The first time, it offers to link the project to your Expo account and
  to make a signing key: say yes to both. Linking writes a project ID into
  `app.json`. Keep that change, and commit it with your next commit: later
  builds read it from the file.

  You should see: a link to the build page, and later the finished APK.

- [ ] **5.7 Install it from the link.** Open the build link on the phone,
  download the APK, and allow installs from the browser when Android asks.

- [ ] **5.8 Keep the app ID and back up the key.** Keep `local.nami.app` as it
  is (docs/design/04, section 6).
  - Back up the cloud key: `eas credentials`, then Android, then download
    the keystore. Keep it like the home key (home guide, step 6.5).
  - The cloud APK is signed with another key than an APK you built at home.
    Android will not install one over the other. Either uninstall the home
    APK first (sync first: uninstalling deletes the phone's own data), or
    upload your home key with `eas credentials` so both builds use the
    same key (to verify).

---

## 6. First sign-in online, and backups

- [ ] **6.1 Sign up on the web.** Open `https://<your-app-address>`, choose
  "Create an account" with your real email, and type the code from the
  email. The online server starts empty.
- [ ] **6.2 Set your PIN** as in the README's "Stage 4, part B checklist".
- [ ] **6.3 The phone.** In the online APK: under "Server settings" (open
  the first time), the server address `https://<your-app-address>`, "Check
  address" (it says "Connected to NAMI."), then sign in and pull to sync. If
  an app that still has home data is pointed at the online address
  (Settings, "Server address"), it asks you to sign in again. After you sign
  in, it says "The server database was reset or replaced". Choose "Download
  fresh".
- [ ] **6.4 Start clean (D12).** As decided in docs/design/04 (section 3,
  step 7, 2026-12-22), the home data stays on the home PC and is not
  copied online. Phones choose "download fresh".
- [ ] **6.5 Backups.** Use the backup that Wasmer's managed PostgreSQL
  offers (see Wasmer notes). Check that one exists before you rely on the
  online copy.
