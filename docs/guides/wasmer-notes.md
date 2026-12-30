# Deploying Nami on Wasmer Edge: research notes

Researched 2026-12-23 from Wasmer's public docs and pages only (no sign-up, no login).
Labels: **[Docs]** = stated on the linked page. **[Inference]** = my reading, not stated. **[Unverified]** = not found in the docs; test it yourself.

Short answer: Wasmer Edge can probably run Nami's Hono API as a Node.js app, but Node.js support is **beta**, runs on a QuickJS engine (not V8), and supports **Node 24.x only**. Wasmer offers a **managed PostgreSQL**. The free plan allows **one app** and **no email sending**, so plan to serve the web files from the API and to use an outside email service.

---

## 1. Deploy from a GitHub repo (private included?)

- [Docs] Steps: dashboard, pick the app, **Settings > Git**, connect GitHub and install the GitHub App on the account that owns the repo, pick the repo, **Connect**, set the **Deployment branch** (usually `main`), **Save changes**. After that, "every commit pushed to the deployment branch creates a new deployment." Source: https://docs.wasmer.io/edge/git/wasmer-for-github
- [Docs] If the repo contains an `app.yaml`, Wasmer applies its values during deployment. Same source.
- [Docs] Fallback: run `wasmer deploy` from a local checkout. Same source, and https://docs.wasmer.io/edge/cli
- [Inference] Private repos: the page does not say "private" outright, but access goes through the GitHub App you install on your account, which is how private repos normally work. Confirm on the first connect.

## 2. Node.js server apps

- [Docs] Node.js support is in **beta**: "Full Node.js support ... (except of `node:cluster`)". Source: https://wasmer.io/posts/nodejs-support-in-wasmer-edge-beta
- [Docs] "Node.js 24.x is the only supported Node.js version" (v26 listed as coming soon). Nami needs 22 or newer, so 24 fits. Same source.
- [Docs] QuickJS is the only public JS engine on Edge for now (V8 not public yet); "Some Node.js modules may require additional compatibility work." Same source.
- [Docs] Hono and Express are offered as starter templates. Sources: https://wasmer.io/templates/hono-starter and the beta post above.
- [Docs] Config lives in `app.yaml` (`kind: wasmer.io/App.v0`, `name`, `package`, `env`, `volumes`, `capabilities`, `health_checks`, `locality`). Source: https://docs.wasmer.io/edge/configuration
- [Unverified] Port: no Node-specific port rule found. The Rust HTTP-server quickstart says Edge expects the server on **port 80**: https://docs.wasmer.io/edge/quickstart/http-server . Make Nami's API read `PORT` from the environment and default to 80, then check the Hono template's `app.yaml` after you create it.
- [Unverified] npm workspaces and the exact build/start commands for a GitHub build are not described. [Inference] The safest route is to start from the Hono template, look at the files it generates, and copy that layout into `apps/api`.
- Fallback if the Node build fails: Hono also has a fetch-handler style (`export default app` / `app.fetch`), which fits Wasmer's JS service-worker (WinterJS) apps. [Inference] That change would mean replacing `@hono/node-server`, and drizzle would need a driver that works without Node TCP sockets. Treat it as a last resort.

## 3. Databases

- [Docs] Wasmer Edge provides **one managed SQL database per app**: **MySQL (default) or PostgreSQL**. Set it in `app.yaml`. Source: https://docs.wasmer.io/edge/learn/databases
  ```yaml
  capabilities:
    database:
      engine: postgres
  ```
- [Docs] Wasmer injects `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME` and `DB_PASSWORD`. **No `DATABASE_URL`**, and the port is **not** the standard 5432. Build the connection string in code. Same source.
- [Docs] TLS uses a private CA: require TLS, but without chain verification. "Do not turn TLS off." Same source.
- [Docs] The only database region listed is `fr-roub1` (Roubaix, France). An app with a database must not list more than one region. Same source.
- [Docs] Free (Hobby) plan: 100 MB database storage; database usage is "free during beta". Source: https://wasmer.io/pricing
- [Unverified] Outbound TCP to an outside Postgres (Neon or Supabase): not documented either way. The architecture page says workloads get sockets and networking through a virtual network: https://docs.wasmer.io/edge/architecture . Test it with one query before relying on it.

## 4. Environment variables and secrets

- [Docs] Plain variables: the `env:` map in `app.yaml`. Source: https://docs.wasmer.io/edge/configuration
- [Docs] Secrets: secure environment variables, managed in the dashboard or with the CLI, hidden until revealed. Source: https://docs.wasmer.io/edge/learn/secrets ; announcement: https://wasmer.io/posts/securing-the-edge-introducing-secrets-in-wasmer-edge
- Put the SMTP password, JWT secret and similar values in **Secrets**, never in `app.yaml` (it sits in the repo).

## 5. Persistent storage

- [Docs] Volumes: `volumes: - name: data, mount: /data`. They are limited to one region, are read-write-many, and "databases and other complex use-cases will not work well just yet." Source: https://docs.wasmer.io/edge/configuration
- [Docs] Hobby plan: 1 GB volume storage. Source: https://wasmer.io/pricing
- [Inference] Do **not** run PGlite on a volume in production. Use real PostgreSQL.

## 6. HTTPS and the default address

- [Docs] `redirect.force_https` defaults to `true`, and custom domains come with HTTPS certificates (up to 50 on Hobby). Sources: https://docs.wasmer.io/edge/configuration , https://wasmer.io/pricing
- [Unverified] Free address format: apps are usually served at a `*.wasmer.app` address. I could not confirm the exact pattern in the docs during this check. The dashboard shows it after the first deploy.

## 7. Email (SMTP)

- [Docs] Wasmer's built-in email uses the `sendmail` interface (`enable_email: true`), and "Email sending requires a paid plan." Source: https://docs.wasmer.io/edge/learn/email
- [Unverified] Whether outbound SMTP to an outside provider on ports 587 or 465 is allowed is **not documented**. Test it once with nodemailer against your provider. If it is blocked, use the provider's HTTPS API instead.

## 8. Free (Hobby) plan limits

Source for all: https://wasmer.io/pricing
- [Docs] **1 app** (summary line), 1 seat, 500 deployments a month, **1,000 build minutes** a month.
- [Docs] Requests: the page conflicts with itself. The table says 1M a month and the summary says "100k visits."
- [Docs] 150 GB bandwidth, 6 active CPU hours, 400 GB-hours memory, 1 GB package storage, 1 GB volume.
- [Docs] Databases: up to 10 MySQL or PostgreSQL, 100 MB storage, free during beta. No cron jobs, no SSH, no email on Hobby.
- [Unverified] Sleeping or scale-to-zero rules are not stated. Pro starts at $10 a month.

## 9. Recommendation for Nami

**Option (a), everything on Wasmer (recommended first try).** One app: the API serves `apps/web/dist` (this fits the one-app free limit) and uses Wasmer's managed PostgreSQL. Email goes through an outside provider, which needs testing (section 7). Risks: Node beta on QuickJS, an unknown npm-workspaces build, database storage capped at 100 MB, database in France only.

**Option (b), Wasmer plus an outside PostgreSQL.** Same, but the database is **Neon Free**. Neon Free limits [Docs, https://neon.com/pricing]: **1 GB storage per project** (20 GB account total), **100 CU-hours per project**, suspends after **5 minutes idle** (cannot be turned off), 5 GB egress per project, 10 branches. This option works only if outbound TCP from Wasmer works (section 3, not verified).

**Option (c), if Wasmer can't run the API.** [Inference, not researched today] Use a host that runs regular Node with GitHub auto-deploy, for example Render's free web service (it sleeps when idle) with Neon for the database. Check that host's current free terms before choosing.

**Steps to try option (a):**
1. On wasmer.io, create an app from the **Hono starter** template: https://wasmer.io/templates/hono-starter . Note the `app.yaml` and the build settings it creates.
2. In Nami, make the API listen on `process.env.PORT` (default 80) and serve `apps/web/dist`.
3. Build the database URL from `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD` with SSL on (`rejectUnauthorized: false`, per the docs' private-CA note).
4. Add `app.yaml` at the repo root, based on the template, with `capabilities.database.engine: postgres`.
5. Push to the private GitHub repo. In Wasmer: **Settings > Git > Connect**, branch `main`, **Save changes**.
6. Add the secrets (SMTP, JWT) in the dashboard, then redeploy.
7. Run the drizzle migrations once against the managed database (from your PC, using the credentials from `wasmer app database list --with-password`).
8. Test: open the web app, sign in from the phone app, and send one test email.
