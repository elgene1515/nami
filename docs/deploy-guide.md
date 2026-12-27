# NAMI online: the deploy guide (start here)

**First version, 2026-12-23.** Written in a hurry and not reviewed by Garp yet. It
hasn't been tried on Wasmer either. Anything that couldn't be confirmed is marked
**"(to verify)"** in the two detail files. Do the steps in this order, and tick them
off there.

| Detail file | What's in it |
|---|---|
| [deploy/code-and-apk.md](deploy/code-and-apk.md) | Your code changes, a PC test, GitHub, email, the APK, first sign-in (by Judai, from the real code) |
| [deploy/wasmer-notes.md](deploy/wasmer-notes.md) | What Wasmer can and can't do, with links to Wasmer's docs (by Mosa) |

You do every step yourself. The office created no accounts and uploaded nothing.

## Before you start: the three big risks

1. **Node on Wasmer is beta.** It runs on QuickJS, a different engine from normal
   Node, and supports Node 24.x only. Nami's API should work, but it has to be
   tried. That's why step 4 starts with a small test app.
   [Wasmer notes §2](deploy/wasmer-notes.md#2-nodejs-server-apps)
2. **The database is the biggest code change.** Today Nami only knows its built-in
   PGlite. Wasmer's PostgreSQL needs a new package and a second database path,
   built from five settings, over a secure connection.
   [Code §1](deploy/code-and-apk.md#1-make-the-api-run-online-your-code-changes),
   [Wasmer notes §3](deploy/wasmer-notes.md#3-databases)
3. **Email:** the free plan has no Wasmer email, so you need an outside email
   service. Whether Wasmer lets its connection through hasn't been checked.
   [Wasmer notes §7](deploy/wasmer-notes.md#7-email-smtp)

Read these two first:
- [The risky points first](deploy/code-and-apk.md#the-risky-points-first)
- [Wasmer notes §9, the recommendation](deploy/wasmer-notes.md#9-recommendation-for-nami)

## The order

- [ ] **0. Set up the home PC.** From the home guide: copy the folder without the top
  `node_modules`, install Node 24, run `npm install`.
  [home-guide.md parts 1 and 2](home-guide.md)
  - Going straight online, you can skip running the API at home (home guide parts 3–5).
  - Node 24 matches Wasmer.
- [ ] **1. Make the code changes.** Production mode, the PostgreSQL path, the
  PC-only parts switched off online, limits behind Wasmer's proxy, the API
  serving the web pages, and the list of settings.
  [Code §1](deploy/code-and-apk.md#1-make-the-api-run-online-your-code-changes)
- [ ] **2. Test on your PC before pushing:** type check, tests, a local production-style start.
  [Code §2](deploy/code-and-apk.md#2-test-it-on-the-pc-before-pushing)
- [ ] **3. Push to a PRIVATE GitHub repo.** Check with `git status` that no `.env`,
  data folder or outbox is included. Keep it private: the logo is for personal use only.
  [Code §3](deploy/code-and-apk.md#3-github-a-private-repository)
- [ ] **4. Wasmer.**
  - [ ] 4a. Deploy Wasmer's own **Hono template** first, to learn its `app.yaml`,
    the port and the start command.
    [Wasmer notes §2](deploy/wasmer-notes.md#2-nodejs-server-apps)
  - [ ] 4b. Create the Nami app from your GitHub repo.
    [Wasmer notes §1](deploy/wasmer-notes.md#1-deploy-from-a-github-repo-private-included)
  - [ ] 4c. Add PostgreSQL to the app.
    [Wasmer notes §3](deploy/wasmer-notes.md#3-databases)
  - [ ] 4d. Enter the settings: names in
    [Code §1](deploy/code-and-apk.md#1-make-the-api-run-online-your-code-changes),
    how to set them in [Wasmer notes §4](deploy/wasmer-notes.md#4-environment-variables-and-secrets).
  - [ ] 4e. Open `https://<your app address>/health` and expect `"ok":true`. Then
    open the address itself and you should see the NAMI sign-in page.
    [Wasmer notes §6](deploy/wasmer-notes.md#6-https-and-the-default-address)
- [ ] **5. Email:** your email service's settings in Wasmer's settings, then a test sign-up code.
  [Code §4](deploy/code-and-apk.md#4-email-online)
- [ ] **6. The APK, built in Expo's cloud,** for your online address. Do this only after 4e works.
  [Code §5](deploy/code-and-apk.md#5-the-phone-apk-from-expos-cloud-build-eas)
- [ ] **7. First sign-in online and backups.** It starts clean (decision D12).
  [Code §6](deploy/code-and-apk.md#6-first-sign-in-online-and-backups)

## If it doesn't work on Wasmer

- **If the API won't start** (QuickJS errors), **or Wasmer blocks the database or
  email connection:** stop there. The fallback is another host,
  [Wasmer notes §9](deploy/wasmer-notes.md#9-recommendation-for-nami), option c
  (a guess, not researched yet).
- **Note what failed** (the error text, never passwords) and bring it to the office.
- Your phone app keeps working offline in the meantime.

## Keep safe

- **Never put** `.env` values, database passwords or email passwords in GitHub. They
  belong only in Wasmer's settings.
- **Keep the app ID** `local.nami.app` and back up the signing key
  ([Code §5](deploy/code-and-apk.md#5-the-phone-apk-from-expos-cloud-build-eas)).
  A cloud-built APK has a different key from a home build, so Android won't
  install one over the other.
- **Back up the online database** the way Wasmer allows
  ([Code §6](deploy/code-and-apk.md#6-first-sign-in-online-and-backups)).
