# Nami: running it on this PC, and moving it online later

**Nothing here has been run.** These are the steps for later: first the
setup order when coding starts, then how the pieces run on this PC, then
the switch to hosted PostgreSQL / Supabase, the Android APK, and the web
hosting. The user runs every step; each says what it does.

---

## 1. Setup order (when coding starts)

1. **Check versions** (list in `01-structure.md`, section 5): Node LTS on
   this PC, current Expo SDK and its React version, Drizzle, PGlite, Hono,
   zod.
2. **Decide on git** for Nami (not part of this design step).
3. **Root files:** `package.json` with `"workspaces": ["apps/*", "packages/*"]`,
   `tsconfig.base.json`, `.gitignore` (`node_modules`, `.env*` except
   `.env.example`, `apps/api/.data/`, `dist/`, `android/`, `ios/`),
   `.editorconfig`.
4. **`packages/shared` first:** money, ids, dates, the zod contracts, the
   sync protocol types, `decide()`, the ledger formulas, with their Vitest
   tests. Everything else depends on it.
5. **`apps/api`:** config reader, database client (PGlite), pg-core schema,
   generated migrations plus the custom migration (trigger, views,
   row-level security, `dataset_id`), migrate script, dev login,
   `/sync/push`, `/sync/pull`, read endpoints for the web. Tests against an
   in-memory PGlite (nothing on disk, nothing else to start).
6. **`apps/mobile`:** Expo app, expo-sqlite + Drizzle schema and migrations,
   the `repo/` layer that writes rows and outbox together, the sync runner,
   then the screens.
7. **`apps/web`:** Vite + React, API client, screens.
8. **Two-device simulation test** (`03-sync.md`, section 15).
9. **First installable APK** (section 4).
10. **Later:** Supabase (section 3).

---

## 2. Running everything on this PC

### Settings come from env files

Each app has a `.env.example` (committed, no real values) and a `.env`
(never committed, made by copying the example). Code reads settings only
through one config file per app, which stops with a clear message if a
required value is missing.

`apps/api/.env.example`

```ini
NODE_ENV=development
HOST=127.0.0.1                 # listen on this PC only
PORT=8787
DATABASE_DRIVER=pglite         # pglite | postgres
PGLITE_DATA_DIR=./.data/pglite # used when DATABASE_DRIVER=pglite
DATABASE_URL=                  # used when DATABASE_DRIVER=postgres; never committed
AUTH_MODE=dev                  # dev | supabase
DEV_JWT_SECRET=                # any long random text; local only
SUPABASE_URL=                  # used when AUTH_MODE=supabase
SUPABASE_JWT_AUDIENCE=authenticated
CORS_ORIGINS=http://localhost:5173
MIN_SCHEMA_VERSION=1           # apps below 4 are refused anyway (OLDEST_SAFE_SCHEMA_VERSION, since 2026-12-28)
```

`apps/mobile/.env.example`

```ini
EXPO_PUBLIC_API_URL=http://localhost:8787
EXPO_PUBLIC_AUTH_MODE=dev
EXPO_PUBLIC_SUPABASE_URL=
EXPO_PUBLIC_SUPABASE_ANON_KEY=
```

`apps/web/.env.example`

```ini
VITE_API_URL=http://localhost:8787
VITE_AUTH_MODE=dev
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

Important: `EXPO_PUBLIC_*` and `VITE_*` values are **built into the app**
and anyone with the APK or the web page can read them. Only public values go
there. The database URL, `DEV_JWT_SECRET` and any Supabase secret key live
**only** in the API's settings. (The Supabase anon / publishable key is
public by design; it is safe only because row-level security is on, see
section 3.)

### The database driver switch (the only code that knows which database)

```ts
// apps/api/src/db/client.ts (sketch)
export async function createDb(cfg: Config) {
  if (cfg.DATABASE_DRIVER === 'pglite') {
    const { PGlite } = await import('@electric-sql/pglite');
    const { drizzle } = await import('drizzle-orm/pglite');
    return drizzle(new PGlite(cfg.PGLITE_DATA_DIR), { schema });
  }
  const postgres = (await import('postgres')).default;
  const { drizzle } = await import('drizzle-orm/postgres-js');
  return drizzle(postgres(cfg.DATABASE_URL, { prepare: false, max: 5 }), { schema });
}
```

The migrate script (`npm run db:migrate -w apps/api`) uses the same switch
and Drizzle's migrator for that driver, with the same `apps/api/drizzle/`
folder. Same files on PGlite and on Supabase.

**As built (stage 1, 2026-12-22):**
- v1 has the PGlite branch only (`openDatabase` in
  `apps/api/src/db/client.ts`). The postgres-js branch, `DATABASE_DRIVER`,
  `DATABASE_URL` and the Supabase settings come with the Supabase move, so
  `apps/api/.env.example` lists only the settings v1 reads.
- Migrations run automatically at every API start (Drizzle's migrator
  remembers which ones already ran), so there is no separate migrate script
  yet and step 0 in the table below is not needed.
- Start: `npm run api` from the `Nami` folder (or `npm run dev -w apps/api`
  to restart on code changes). See `README.md`.
- Empty `DEV_JWT_SECRET`: the API makes a random secret and keeps it in
  `apps/api/.data/dev-jwt-secret`, so it is reset together with the data.

### The PGlite data folder

- `apps/api/.data/pglite/` is created the first time the migrate script or
  the API runs. It holds a real PostgreSQL database. Never committed.
- **One process at a time** may open it: stop the API before running the
  migrate script, and the other way round.
- **Backup:** stop the API, copy the folder.
- **Reset:** stop the API, delete the folder, run the migrate script again.
  The new database gets a new `dataset_id`, so phones answer
  `409 dataset_changed` and offer "download fresh" or "upload this phone's
  data" (`03-sync.md`, section 13). In dev mode the user ID is made from the
  email (UUID v5). The accounts are gone with the reset too (stage 4 part
  B), so the user signs up again with the same email: that gives the same
  ID, and "upload this phone's data" puts everything back.

### The processes the user would start (three terminals)

| # | Command (from the `Nami` folder) | What it does |
|---|---|---|
| 0 | `npm run db:migrate -w apps/api` | Once at the start and after each schema change: creates or updates the local PGlite database. Run while the API is stopped. |
| 1 | `npm run dev -w apps/api` | Starts the API at `http://127.0.0.1:8787` (this PC only), restarting on code changes. |
| 2 | `npm run dev -w apps/web` | Starts the web app at `http://localhost:5173`. |
| 3 | `npm run start -w apps/mobile` | Starts the Expo dev server; the app opens in **Expo Go** on the phone. |

### Getting the phone to reach the API

**As built (stage 3 fix round, 2026-12-23, Garp's review S4):** the README
("Test on your phone") follows this table. Route 1 is USB + `adb reverse`
(`npm run mobile:usb`, API address `http://127.0.0.1:8787`): the API
stays on `127.0.0.1`, no `.env` change, no firewall rule. Route 2 is the
same Wi-Fi, only on the user's home Wi-Fi or own phone hotspot, never a
company or public network: `HOST=0.0.0.0` in `apps/api/.env` (stage 4
part B: sign-in needs the account's password or PIN; `DEV_LOGIN_CODE` is
no longer used, and no setting turns the dev sign-in on), firewall on
Private networks only. Passwords, PINs and codes cross that Wi-Fi as plain
`http`, so the README warns to use it only at home or on an own hotspot,
with a Nami password used nowhere else. The README says what
it opens (ports 8787 and 8081 to that network, plain `http`) and how to
undo it afterwards (delete the `HOST` line, remove the Node.js firewall
rule, set the network back to Public). The emulator row was not built into
the README.

| Option | How | Notes |
|---|---|---|
| **USB cable + `adb reverse`** (pick; README route 1) | `adb reverse tcp:8787 tcp:8787` (API) and `adb reverse tcp:8081 tcp:8081` (Expo's bundler); start Expo with `--localhost` (`npm run mobile:usb`). The app uses `http://127.0.0.1:8787`. | The API stays on `127.0.0.1`; nothing is opened to the network. Needs Android platform-tools (`adb`) and USB debugging on the phone. |
| Android emulator | The app uses `http://10.0.2.2:8787` (the emulator's name for the PC). | Needs Android Studio and its emulator. |
| Same Wi-Fi | The API listens on the PC's network address (`HOST=0.0.0.0`); the app uses `http://<PC address>:8787`. Sign-in needs the account's password or PIN (stage 4 part B); no setting turns on the dev sign-in without a password (from 2026-12-22 to part B it needed `DEV_LOGIN_CODE`; that setting is no longer used). Passwords, PINs and codes cross the Wi-Fi unencrypted. | Opens ports 8787 and 8081 on this PC to the local network, over plain `http`. Only on home Wi-Fi or the phone's own hotspot, never a company or public network (README route 2, with the clean-up afterwards). Last choice. |

Plain `http://` works in Expo Go and development builds. A release APK
blocks plain HTTP by default; that is fine, because the hosted API uses
HTTPS.

---

## 3. Switching to hosted PostgreSQL / Supabase

The code does not change. Settings change, migrations run once on the new
database, and the apps sign in with Supabase Auth.

1. **Create the Supabase project** (user, in the Supabase dashboard): free
   plan, a region near the Philippines (for example Singapore). Note the
   project URL, the anon / publishable key, and the database connection
   strings (direct, session pooler, transaction pooler).
2. **Run the migrations on it** (from this PC): put
   `DATABASE_DRIVER=postgres` and the **session pooler** connection string
   in a separate, uncommitted env file for the migrate script, then run
   `npm run db:migrate -w apps/api`. (The direct connection may be IPv6
   only; the session pooler works over IPv4. To verify.)
3. **Check in the dashboard:** the seven synced tables plus `app_users`,
   `user_sync_counters`, `devices`, `sync_mutations`, `server_meta` exist;
   every table shows row-level security **enabled** with **no policies**;
   the `nami_stamp_row` triggers exist.
4. **Switch login to Supabase Auth:**
   - Dashboard: enable the Email provider (email and password, or a 6-digit
     email code, which is the easiest on a phone).
   - API settings: `AUTH_MODE=supabase`, `SUPABASE_URL`. The API checks each
     token with Supabase's public signing keys
     (`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`, via `jose`): signature,
     expiry, audience `authenticated`. The token's `sub` is the user ID. On
     a new user's first call the API creates `app_users`, the counter row
     and the default categories.
   - Mobile and web settings: `AUTH_MODE=supabase`, Supabase URL and anon
     key. The apps use `supabase-js` only to sign in and refresh the session,
     and send `Authorization: Bearer <access token>` to the Nami API. On the
     phone the session is stored with a secure-storage adapter (check
     Supabase's current Expo guide; very long session data may need
     encrypted storage instead of SecureStore alone).
   - The API refuses to start with `AUTH_MODE=dev` when
     `NODE_ENV=production`, so the dev login cannot reach the internet.
5. **Host the API** (section 3.1), with `DATABASE_DRIVER=postgres`, the
   **transaction pooler** connection string (`prepare: false` is already in
   `client.ts`), `AUTH_MODE=supabase`, `NODE_ENV=production`,
   `CORS_ORIGINS` = the web app's address. Secrets go into the host's secret
   settings, never into files.
6. **Point the apps at it:** `EXPO_PUBLIC_API_URL` and `VITE_API_URL` = the
   hosted API's `https://` address; build a new APK (section 4) and deploy
   the web (section 5).
7. **Practice data: start clean** (the user's decision, 2026-12-22, D12 in
   `01-structure.md`): phones answer `409 dataset_changed`; choose
   "download fresh". The old data stays in the PGlite folder and is not
   copied. (For the record, the path not taken: a one-off script copying
   rows to Supabase with the user ID and the default categories' fixed IDs
   re-made.)
8. **Read-only checks afterwards:** sign in on the phone and the web, add a
   transaction on each, see it on the other. Ask the Supabase REST address
   for a table with only the anon key: it must return nothing.

### Row-level security notes

- Supabase publishes every table in the `public` schema through its
  automatic REST API to anyone holding the anon key, and that key ships
  inside the app. **Row-level security enabled with no policies** (already
  in the custom migration) makes those requests see and change nothing.
- The Nami API connects as the owner of the tables, which row-level
  security does not restrict, so the API works unchanged.
- Never put the service-role / secret key or the database URL into the
  mobile or web app.
- If the apps should ever talk to Supabase directly (for example Supabase
  Realtime as a "something changed, pull now" signal), add per-table
  policies: read where `user_id = auth.uid()`; insert and update with the
  same check; no delete policy (soft delete only). The sequence trigger
  numbers such writes correctly too. But validation and the conflict check
  live in the API, so **writes should stay on the API**; direct access is
  best limited to reading.

### 3.1 Where the API runs

| Option | Notes |
|---|---|
| **A small Node host** (for example Render, Railway or Fly.io; free plans and their limits to verify) (pick) | Same Node code as on this PC; HTTPS included; secrets in the host's settings. Free plans may sleep when idle, so the first sync after a pause is slower. |
| Supabase Edge Functions | Hono runs on Deno, so the API could move there; needs a Deno entry file, and Drizzle with postgres-js on Deno must be checked. Worth a look later, not first. |

---

## 4. Building the Android APK

| Option | Needs on this PC | Good | Not so good |
|---|---|---|---|
| **Expo Go** | Nothing (Expo Go app on the phone) | Instant; for daily prototyping | Not an installable APK; only the native modules built into Expo Go |
| **EAS Build in the cloud**, `preview` profile with `buildType: "apk"` | `eas-cli`, a free Expo account | No Android SDK or Java needed; Expo keeps the signing key; the result is a download link | The project source is uploaded to Expo's servers; the free plan has queue waits and a monthly build limit (to verify) |
| EAS local build (`eas build --local`) | Android SDK, Java; macOS or Linux (on Windows probably only through WSL, to verify) | Same profiles, no upload | Heavy setup |
| **Local Gradle** (`npx expo prebuild -p android`, then `gradlew assembleRelease` in `android\`, both with `EXPO_NO_TELEMETRY=1`: README "Build the APK at home") | Android Studio (SDK), the Java version the SDK asks for; several GB | Fully offline, no account | The user keeps and backs up the signing key; the generated `android\` folder stays out of git |

**Pick:** Expo Go for everyday work; **EAS Build (cloud) preview APKs** for
installable builds; local Gradle if uploading the source to Expo is not OK
from this PC (open question 4 in `01-structure.md`).

`apps/mobile/eas.json` (sketch):

```json
{
  "cli": { "appVersionSource": "remote" },
  "build": {
    "development": { "developmentClient": true, "distribution": "internal" },
    "preview": {
      "distribution": "internal",
      "android": { "buildType": "apk" },
      "autoIncrement": true,
      "env": { "EXPO_PUBLIC_API_URL": "https://<hosted-api-address>",
               "EXPO_PUBLIC_AUTH_MODE": "supabase" }
    },
    "production": { "android": { "buildType": "app-bundle" }, "autoIncrement": true }
  }
}
```

Steps for the first preview APK (later):
1. Install the EAS command-line tool (`npm install -g eas-cli`).
   Before the next steps, in the same PowerShell window:
   `$env:EXPO_NO_TELEMETRY = '1'`, Expo's switch for its usage data (as in
   README "Build the APK at home"; whether `eas-cli` honours it too is to
   verify). This route uploads the project source to Expo anyway (table
   above).
2. `eas login` (the Expo account).
3. `eas build:configure` once in `apps/mobile`.
4. `eas build -p android --profile preview`.
5. Open the download link on the phone, allow "install unknown apps" for the
   browser, install.

**So the phone's data survives APK updates:**
- Keep the same Android package name (`android.package` in the app config,
  for example `com.<your-name>.nami`): choose it once, never change it.
- Sign every APK with the **same key**. EAS keeps it; download a backup with
  `eas credentials`. With local Gradle, keep the keystore file and its
  passwords safe outside the project. A different key means uninstalling
  first, which deletes the local database.
- Set `android.allowBackup: false` in the app config. Otherwise Android's
  automatic backup could restore an old copy of the database (an old outbox
  and an old cursor) after a reinstall.
- Uninstalling the app or "Clear data" deletes the local database. Anything
  not synced yet is lost, so the settings screen shows "N changes not synced
  yet".

---

## 5. Hosting the web app

`npm run build -w apps/web` produces static files in `apps/web/dist/`.

| Option | Notes |
|---|---|
| **A static host** (for example Cloudflare Pages or Netlify; free plans to verify) (pick) | Fast everywhere, free, HTTPS included. Set the "all paths go to `index.html`" rule for the single-page app. Add its address to the API's `CORS_ORIGINS`. |
| Served by the API itself | One deployment and no CORS, but the page is slow whenever a free API host is waking up. Its own address must still be in `CORS_ORIGINS`: browsers send Origin on the page's POSTs, and the API refuses any origin not in the list (re-check 2, RN2). |

---

## 6. Before the first real deployment (checklist)

| Check | Why |
|---|---|
| `AUTH_MODE=supabase` and `NODE_ENV=production` on the hosted API | The dev login must never be reachable online |
| Row-level security enabled on every table; no policies unless planned | The anon key is public |
| No secret in `EXPO_PUBLIC_*` or `VITE_*` | Those values are readable by anyone |
| Signing key backed up; package name final | Otherwise updates need an uninstall and local data is lost |
| `MIN_SCHEMA_VERSION` set to the oldest app version still in use (the server never goes below `OLDEST_SAFE_SCHEMA_VERSION`, 4 since 2026-12-28, whatever this says) | Old phones keep syncing, too-old ones get a clear "update the app" |
| A database backup plan on Supabase (the free plan's backups, to verify) | It is the user's money history |
| The v1 accounts (`AUTH_MODE=dev`, which `config.ts` allows only with `NODE_ENV` development or test) are not what goes online: the hosted API signs in with Supabase. If they ever run behind a proxy, leave `isThisPc` out in `apps/api/src/server.ts` | Behind a proxy on the same machine every caller would look like the PC and get its larger per-email code limit (re-check RS1); without `isThisPc` nobody does, and the 429 answers stop pointing to a PC nobody can reach |
