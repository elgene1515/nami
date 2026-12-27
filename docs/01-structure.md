# Nami: project structure and tool choices

Nami is an offline-first personal finance ledger: an Android app (Expo, React
Native) that saves everything to SQLite on the phone first, a web app, and a
small sync API in front of PostgreSQL. This document covers the folder
layout and the tools. The schema is in `02-schema.md`, the sync flow in
`03-sync.md`, running and deploying in `04-local-and-deploy.md`.

---

## 1. Assumptions and open questions

### Already decided by the user

| # | Decision |
|---|---|
| D1 | One person's own data, on several devices (phone, web, maybe a second phone). No shared household ledgers. |
| D2 | Every row belongs to a user (`user_id`). Stage 4 part B: own accounts (email confirmed with a code, password or optional PIN, personal details); Supabase Auth maybe later. |
| D3 | Philippine peso (PHP) by default; every wallet has its own currency code. |
| D4 | Android first. |
| D5 | Phone: SQLite (expo-sqlite + Drizzle sqlite-core). Server now: PGlite (real PostgreSQL inside Node, data in a project folder). Later: hosted PostgreSQL / Supabase with the same migrations. |
| D6 | A small own sync API (Node) in front of the server database, now and later. |
| D7 | Deploy-ready from day one: settings from env files, migrations kept in the repo, login swappable. |
| D8 | No git for this step. |
| D9 | **Stashes are earmarks inside a wallet** (decided 2026-12-22; was assumption A1). Allocating does not lower the wallet's balance, only its "available" amount. |
| D10 | **No split transactions in v1** (decided 2026-12-22; was A3). One category per transaction. |
| D11 | **Pesos only in v1** (decided 2026-12-22; was A2). Every currency code is `PHP`; the column stays so other currencies can be added later. No cross-currency transfers. |
| D12 | **Start clean when moving to Supabase** (decided 2026-12-22; was open question 5). The local practice data is not copied over. |

### Assumptions I made (the user can overturn any of them)

A1, A2 and A3 below are now decisions D9, D11 and D10.

"Changes the design" means the tables or the sync rules would change, not
just a screen.

| # | Assumption | Changes the design? |
|---|---|---|
| A1 | **Stashes are earmarks inside a wallet.** Allocating 500 from GCash to "Emergency fund" does not lower the GCash total (it still matches the GCash app); it lowers GCash's "available" amount. See `02-schema.md` section 6. | **Yes** (balance formula only; tables stay the same) |
| A2 | **No currency conversion in v1.** Transfers, stash movements and loan payments only between records of the same currency. | **Yes** if cross-currency transfers are needed (rate + second amount on transfers) |
| A3 | **One category per transaction** (no split transactions). | **Yes** if splits are needed (a `transaction_lines` table) |
| A4 | **Loan interest is not calculated by the app.** Interest or penalties are recorded by the user as "charge" entries; lending more to the same person is a new loan. Reason: anything the app generates by itself on two offline devices would be generated twice. | **Yes** if automatic schedules are wanted |
| A5 | Counterparty on a loan is free text (name), not a contacts list. | Small (a `counterparties` table later) |
| A6 | Categories are flat (no sub-categories). A default set is created with fixed IDs so two devices never create "Food" twice. | Small |
| A7 | No recurring transactions and no receipt photos in v1. | Recurring: small (needs fixed IDs per occurrence). Photos: **yes** (file storage) |
| A8 | Transactions carry a calendar date (`occurred_on`, e.g. `2026-12-22`), no time of day. | Small |
| A9 | The first launch on a new device needs one online sign-in. After that the app works fully offline. | Small |
| A10 | Personal data volume: up to tens of thousands of rows per user. Totals are computed from entries on the fly. | Only at much larger volume |
| A11 | One local database file per signed-in user on the phone. | Small |
| A12 | Credit cards are a wallet of kind `credit` whose balance goes negative. | Small |

### Open questions for the user

1. ~~Stash model~~: decided, earmark inside a wallet (D9).
2. ~~Split transactions~~: decided, not in v1 (D10).
3. ~~Multi-currency~~: decided, pesos only in v1 (D11).
4. **APK builds (still open, the user's call; not needed for v1 testing in
   Expo Go):** is it OK to use Expo's cloud build service (EAS) from this
   PC, which uploads the app's source to Expo? If not, the local Gradle
   build needs the Android SDK and a JDK installed here.
5. ~~Moving to Supabase later~~: decided, start clean (D12).

Question 4 does not block the code: the folder layout and the sync engine
are the same for either answer.

---

## 2. The monorepo

One repository, three apps, one shared package. npm workspaces tie them
together.

```
Nami/
├─ package.json            root: "workspaces", shared scripts only, no app code
├─ package-lock.json       one lock file for the whole repo
├─ tsconfig.base.json      TypeScript settings every package extends
├─ .gitignore              node_modules, .env*, apps/api/.data/, dist/, android/, ios/
├─ .editorconfig           same line endings and indentation everywhere
├─ docs/                   these design documents
│
├─ apps/
│  ├─ mobile/              Expo (React Native) app, Android first
│  │  ├─ app/              screens (expo-router: one file per screen)
│  │  ├─ src/
│  │  │  ├─ db/
│  │  │  │  ├─ schema.ts   SQLite tables (Drizzle sqlite-core)
│  │  │  │  ├─ views.ts    balance views (wallet_entries, ...)
│  │  │  │  └─ client.ts   opens expo-sqlite, wraps it in Drizzle, runs migrations
│  │  │  ├─ repo/          the only code that writes domain rows; writes row + outbox in one transaction
│  │  │  ├─ sync/          sync runner: push, pull, triggers, backoff (I/O glue only)
│  │  │  ├─ auth/          sign-in screen logic, token in expo-secure-store
│  │  │  └─ features/      wallets, transactions, stashes, loans: hooks and components
│  │  ├─ drizzle/          generated SQLite migrations, bundled into the app
│  │  ├─ drizzle.config.ts dialect sqlite, driver expo
│  │  ├─ app.config.ts     Expo config (reads EXPO_PUBLIC_API_URL)
│  │  ├─ eas.json          build profiles (development, preview = APK, production)
│  │  ├─ metro.config.js   bundler config (monorepo + .sql files for migrations)
│  │  ├─ babel.config.js   inline-import plugin for .sql migration files
│  │  └─ .env.example      the variables the app needs, no values that matter
│  │
│  ├─ web/                 React + Vite, online-only
│  │  ├─ src/
│  │  │  ├─ api/           typed client for the API (uses shared contracts)
│  │  │  ├─ routes/        pages
│  │  │  └─ features/      wallets, transactions, stashes, loans
│  │  ├─ index.html
│  │  ├─ vite.config.ts
│  │  └─ .env.example
│  │
│  └─ api/                 Node sync + read API (Hono)
│     ├─ src/
│     │  ├─ db/
│     │  │  ├─ schema.ts   PostgreSQL tables (Drizzle pg-core)
│     │  │  └─ client.ts   picks PGlite or postgres-js from env (v1: PGlite only)
│     │  ├─ auth/          AuthVerifier interface: dev login now, Supabase JWT later
│     │  ├─ sync/          POST /sync/push, GET /sync/pull
│     │  ├─ routes/        read endpoints for the web app (balances, lists)
│     │  ├─ config.ts      reads and checks env (fails fast on missing values)
│     │  └─ server.ts      starts Hono on Node
│     ├─ drizzle/          generated PostgreSQL migrations + custom SQL (triggers, views)
│     ├─ drizzle.config.ts dialect postgresql
│     ├─ .data/            PGlite data folder (created on first run, never committed)
│     └─ .env.example
│
└─ packages/
   └─ shared/              plain TypeScript: no React, no database driver
      └─ src/
         ├─ money.ts       minor units: parse "1,234.50" to 123450, format, currency exponents
         ├─ ids.ts         UUID v7 for new rows; fixed UUIDs for default categories
         ├─ dates.ts       'YYYY-MM-DD' calendar dates (no time zone surprises)
         ├─ entities.ts    one zod schema per synced table = the sync contract
         ├─ seeds.ts       the default category list (both sides use it)
         ├─ ledger.ts      balance formulas as pure functions (tests, web, mobile)
         └─ sync/
            ├─ protocol.ts push/pull request and response types (zod)
            ├─ fields.ts   per table: which fields are "money/meaning" vs "display only"
            └─ merge.ts    the conflict decision as a pure function (server uses it; tests use it)
```

### Why each folder exists

| Folder | Reason |
|---|---|
| `apps/mobile` | The offline-first app. Owns its SQLite schema and migrations because they are bundled into the APK and run on the phone. |
| `apps/mobile/src/repo` | One place where domain rows are written, so every save also writes its outbox entry in the same SQLite transaction. Screens never write tables directly. |
| `apps/mobile/src/sync` | Network and timing glue (when to sync, HTTP calls, applying responses). The decisions themselves live in `packages/shared/src/sync`. |
| `apps/web` | The web app. Online-only (see section 4), so it has no local database. |
| `apps/api` | The only component that talks to PostgreSQL. Owns the PostgreSQL schema and migrations because it is the one that applies them. |
| `apps/api/drizzle` | Migrations are generated files kept in the repo; the same files run on PGlite now and on Supabase later. |
| `apps/api/.data` | PGlite's data folder on this PC. Ignored by git. Deleting it resets the local server database. |
| `packages/shared` | Everything that must be identical on phone, web and server: money math, IDs, the sync contract, the conflict rule, the balance rule. One copy means the phone and the server can never disagree on a rule. |

**As built (stage 2, 2026-12-22), `apps/web`:** `src/api/` (client,
session, types), `src/lib/` (forms, mutations, conflicts, save, format,
route), `src/screens/` (one file per screen with its forms) and `src/ui.tsx`
instead of `routes/` and `features/`. No router library: hash routes
(`#/wallets`, `#/stashes/<id>`, ...) in `lib/route.ts`. No state
library: a React context with a version number that reloads the lists after
every save. React is pinned to 19.3.0, the version of the Expo SDK 58
template. The browser keeps only the sign-in, a device ID per user, and the
open sync issues (`03-sync.md`, section 9). Wallets and stashes are
archived from the web, never deleted. A category can be archived or
deleted (the user's request, 2026-12-22): its transactions are first moved
to a category the user picks or to no category. A loan can be archived or
deleted; deleting it deletes its entries first and then the loan
(`03-sync.md`, section 9, As built).

**As built (stage 3, 2026-12-22), `apps/mobile`:** Expo SDK 58 (React
Native 0.88.2, React 19.3.0, the one React copy of the monorepo), runs in
Expo Go. `App.tsx` + `index.ts` (the crypto polyfill loads first),
`src/db/` (Drizzle sqlite-core schema, `migrations.ts` bundled from
`drizzle/` by `scripts/bundle-migrations.mjs`, `open.ts` one database file
per user), `src/repo/` (every local save and its outbox entry, the queries
for the screens), `src/sync/` (API client, push, pull, conflict choices,
resets, the engine), `src/state/` (app state, navigation, the sync
scheduler, settings in expo-secure-store), `src/ui/` (theme, kit, format)
and `src/screens/`. Not built as planned: no `app/` router folder and no
router package (five tabs and a small stack in `src/state/nav.tsx`; a
folder named `src/app` made Expo assume Expo Router, so it is
`src/state`); no `app.config.ts`, `eas.json` or `babel.config.js`
(`app.json` and the Expo defaults are enough for Expo Go); no
`.env.example` for the phone (the API address is typed in the app and
saved on the phone). The forms moved from `apps/web` to
`packages/shared/src/forms.ts` (`@nami/shared/forms`), so web and phone
check input the same way. `npm run mobile` (Wi-Fi) and `npm run mobile:usb` (cable, `--localhost`; fix round 2026-12-23) start Expo through
`scripts/expo.mjs` with `EXPO_NO_TELEMETRY=1` and `EXPO_OFFLINE=1`.

### Why there is no shared `packages/db`

The phone schema (Drizzle sqlite-core) and the server schema (Drizzle
pg-core) are written in two different Drizzle dialects, so one file cannot
serve both. Each schema lives next to the app that runs its migrations.
What keeps them in step is the zod contract in `packages/shared/src/entities.ts`:
a small test on each side checks that every contract field exists as a
column with a compatible type (later, when coding starts).

---

## 3. Workspace tool: npm workspaces

| Option | Verdict |
|---|---|
| **npm workspaces** | **Pick.** Comes with Node (already on this PC), nothing extra to install, supported by Expo's monorepo setup. Root `package.json` lists `"workspaces": ["apps/*", "packages/*"]`; run a script in one app with `npm run dev -w apps/api`. |
| pnpm workspaces | Faster installs and stricter, but one more tool, and Expo has needed `node-linker=hoisted` with pnpm in past SDKs (to verify for the current SDK). Easy to switch to later. |
| Turborepo / Nx | Task caching for big repos. Not needed for three apps; can be added on top later without moving folders. |

House rules for the workspace:
- `packages/shared` is consumed as TypeScript source (`"main": "src/index.ts"`),
  no build step. Metro (mobile), Vite (web) and `tsx` (API in dev) all
  compile it directly; the API's production bundle (`tsup` or `esbuild`)
  bundles it in.
- **Use the same React version in web and mobile.** Expo pins the React
  version per SDK. If the web app uses a different one, npm puts two copies
  in `node_modules` and Metro can pick the wrong one. Pin the web app to
  Expo's version.
- Every package `extends` `tsconfig.base.json` with `strict: true`.

---

## 4. Main tool choices

| Area | Choice | Why |
|---|---|---|
| Mobile framework | **Expo (React Native), expo-router** | Fastest route to an Android APK from TypeScript; Expo Go runs the app on a phone without any build while prototyping. |
| Phone database | **expo-sqlite + Drizzle ORM (sqlite-core)** | Built into Expo (works in Expo Go), file survives restarts and APK updates. Drizzle gives typed queries, generated migrations bundled into the app, and `useLiveQuery` so screens refresh when data changes. |
| IDs | **UUID v7, made on the device** | Creates never need the server. v7 is time-ordered, which keeps PostgreSQL indexes compact. The time part comes from the phone clock but is never used for any logic, only for uniqueness and index order. Needs `expo-crypto` for random bytes. |
| Validation and contracts | **zod** in `packages/shared` | One schema per synced table checks data on the phone before queueing, on the API on arrival, and in the web forms. |
| Web | **React + Vite**, **TanStack Query**, React Router | Plain React for a wide-screen, keyboard-friendly ledger. TanStack Query caches API reads in memory and refetches when the tab regains focus. |
| Web data model | **Online-only** against the API | See below. |
| API | **Node + Hono** (`@hono/node-server`) | Small, typed, built-in zod validation. Hono also runs on Deno and edge runtimes, so the API could move to Supabase Edge Functions later without a rewrite (to verify when deploying). |
| Server database now | **PGlite** (`@electric-sql/pglite`) | Real PostgreSQL compiled to WebAssembly, started inside the API process, data in `apps/api/.data/pglite`. Nothing to install, and the SQL (triggers, views, row locks) is the same as on hosted PostgreSQL. |
| Server database later | **Supabase PostgreSQL** via **postgres-js** | Same Drizzle pg-core schema and same migration files; only `DATABASE_DRIVER` and `DATABASE_URL` change. |
| Server ORM | **Drizzle (pg-core) + drizzle-kit** | Same ORM as the phone; migrations generated into `apps/api/drizzle`. Triggers and views go into custom migration files (drizzle-kit does not generate triggers). |
| Auth | **`AuthVerifier` interface** with two implementations | `dev`: tokens signed with a local secret (HS256, via `jose`), carrying the user's `session_version`. Stage 4 part B: issued by `/auth/register` + `/auth/verify` (email code), `/auth/login` (password or 6-digit PIN, with lockouts) and `/auth/reset`; passwords, PINs and codes hashed with scrypt (Node's built-in crypto, no package). Codes go by email through **nodemailer** when the `SMTP_*` settings exist, otherwise to files in `apps/api/dev-outbox`. `POST /auth/dev-login` stays for tests only: the tests turn it on when they build the app, no setting does (`DEV_LOGIN_CODE` is no longer used since the stage 4 review), so the running API answers 404. `/auth/*` has a request limit per device (60 per 10 minutes, in memory), on top of the code limits per email. `supabase`: verifies Supabase Auth access tokens. Chosen by `AUTH_MODE`; the API refuses to start in `dev` mode when `NODE_ENV=production`. |
| Tokens on the phone | **expo-secure-store** | Android Keystore backed; never in SQLite or AsyncStorage. |
| Connectivity | **@react-native-community/netinfo** (or `expo-network`) | Triggers a sync when the phone comes back online. |
| Background sync | **expo-background-task** | Best effort (Android decides when; about every 15 minutes at best). The main sync path is app start, foreground and reconnect. |
| Tests | **Vitest** | Pure rules in `packages/shared`; the API against a fresh in-memory PGlite per test (no external database at all); a two-device sync simulation in Node. |

### The web app: online-only (my decision)

The web app reads and writes through the API and keeps no local database.

- **One offline engine to get right, not two.** The requirement is
  offline-first on the phone. A browser offline store (IndexedDB or SQLite
  in WebAssembly) would double the sync work for little gain on a PC that is
  normally online.
- **Same rules anyway.** Web edits go through the same `POST /sync/push`
  endpoint as the phone, with the same "expected values", so the conflict
  rule is identical: if the phone changed a record after the web page loaded
  it, the web gets a conflict and shows the current version.
- **Totals come from the server** (the same balance view as on the phone),
  so the web never computes money itself.
- **Later option:** a local cache can be added to the web without changing
  the API, because the API already speaks the push/pull protocol.

### Alternatives considered (not picked)

| Alternative | Why it is attractive | Why not now |
|---|---|---|
| **PowerSync** (or ElectricSQL) with Supabase | Ready-made SQLite-to-PostgreSQL sync; would replace most of `03-sync.md`. | The requirements spell out a custom queue, cursor and idempotent upserts, which is the point of the practice. A hosted sync service also adds an account and possible cost (to verify). It stays the escape hatch if the custom sync becomes a burden. |
| **Expo for web too** (react-native-web) | One codebase for both UIs. | The web would then also need the offline story (expo-sqlite on web is still experimental and needs special headers), and wide-screen ledger tables are easier in plain React. Shared logic is already shared through `packages/shared`. |
| **op-sqlite** instead of expo-sqlite | Faster SQLite driver. | Needs a development build (not Expo Go). Speed is not a problem at personal data volume. |
| **WatermelonDB** | Mature offline database for React Native with a sync protocol. | Its own model layer instead of SQL/Drizzle, and it does not cover the server side. |
| **Fastify or Express** for the API | Very common. | Fine choices too; Hono wins only on portability and built-in typing. |

---

## 5. Versions to verify before coding

I had no web access for this design, so no version numbers are fixed here.
Before the first install, check the current stable version and these points:

| Item | What to check |
|---|---|
| Node.js | The LTS version the current Expo SDK requires; the version on this PC. |
| Expo SDK | Current SDK number; its React and React Native versions (pin the web app's React to match); monorepo support with npm workspaces (automatic Metro config). |
| expo-sqlite | Works in Expo Go; Drizzle driver name (`drizzle-orm/expo-sqlite`); `enableChangeListener` for `useLiveQuery`. |
| drizzle-orm / drizzle-kit | `check()` constraints for sqlite-core and pg-core; array form of the table extras callback; `driver: 'expo'` for mobile migrations; `--custom` migrations for triggers; view support (`sqliteView`, `pgView`); PGlite driver (`drizzle-orm/pglite`) and migrator. |
| @electric-sql/pglite | PostgreSQL major version inside it; plpgsql available (needed for the sequence trigger); persistence to a folder in Node. |
| postgres (postgres-js) | `prepare: false` needed with Supabase's transaction pooler. |
| Hono, @hono/node-server, @hono/zod-validator | Current major versions. |
| zod | Major version (v3 vs v4 API differences). |
| jose | JWKS verification for Supabase's signing keys. |
| expo-background-task | Replaces expo-background-fetch; minimum interval; works in Expo Go or needs a development build. |
| eas-cli | `buildType: "apk"` in the preview profile; free plan build limits; `eas build --local` support on Windows (I expect it is macOS/Linux only). |
| Supabase | Signing keys (asymmetric JWKS vs legacy JWT secret) for new projects; connection pooler ports and modes. |
