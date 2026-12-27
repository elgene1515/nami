# Judai's fixes for Garp's stage 4 review

Replies to `docs/reviews/garp-stage4.md`, 2026-12-23. Verdict was: no
must-fix, part A OK; S1 to S4 to be fixed before part B is done.

Every S item has a test that was run on the old code first and failed
there (9 of the 10 tests in `apps/api/test/review-stage4.test.ts` failed;
the 10th, "the right code does not count as a wrong one", guards the S1 fix
itself). Then the fix, then all checks again.

## S1: wrong codes are counted per email, over an hour and a day

**Fixed.**

- `packages/shared/src/account.ts`: `CODE_WRONG_PER_HOUR = 10`,
  `CODE_WRONG_PER_DAY = 20`.
- `apps/api/src/auth/accounts.ts`:
  - `saveCode` no longer deletes older codes. It marks them used (they stop
    working at once) and deletes only rows older than a day, so their wrong
    tries keep counting.
  - `wrongCodes` adds up `tries` for the user and purpose (sign-up and
    reset are counted separately) over the last hour and the last day.
  - A new code (register, resend, forgot) is refused with 429 `too_many`
    when either limit is reached.
  - `useCode` checks the window before it takes a try, so past the limit
    even the right code is refused.
  - When a code works, its try is given back (`tries - 1`), so `tries`
    counts wrong tries only and normal use never fills the window.
  - The "tries left" in the answer is the smaller of this code's tries and
    the window's. The last one says how long to wait.
- The answers in both apps are the server's own text, shown as they are:
  "Too many wrong codes for this email in the last hour. Wait an hour,
  then ask for a new code." (or "in the last day ... Wait a day").
- No schema change: `used_at` now also means "replaced". Documented in
  `docs/02-schema.md`.
- Tests:
  - sign-up: 5 + 3 + 2 wrong over three codes, then the right code of the
    third is refused (429), no new code is sent and no email goes out; an
    hour later it works;
  - reset: 20 wrong in a day is refused even after the hour; a day later
    it works;
  - twelve good resets in a row never hit the limit.

## S2: a password reset removes the PIN

**Fixed.**

- `resetPassword` clears `pin_hash`, `pin_failures` and `pin_locked_at`.
- The answer is `ResetDone` (shared): the sign-in plus `pin_removed`,
  which is true when there was a PIN.
- Web (`client.resetPassword` returns `{ session, pinRemoved }`) and phone
  (`PhoneApi.resetPassword` returns `ResetDone`): when a PIN was removed,
  the Reset screen goes to the PIN step titled "Your new password is
  saved", with the notice "Your PIN was removed with the password reset, so
  it no longer signs in. Set a new one now, or skip and set it later in
  Settings." It does not ask for the password again.
- Tests:
  - API: a PIN set before the reset no longer signs in, and `has_pin` is
    false;
  - without a PIN, `pin_removed` is false;
  - the old reset test now expects the PIN gone;
  - web and phone tests for the same.

## S3: row-level security on `auth_codes`

**Fixed**, migration written last as asked.

- `apps/api/drizzle/0005_auth_codes_rls.sql` (custom, additive):
  `ALTER TABLE "auth_codes" ENABLE ROW LEVEL SECURITY;`.
- Written as one complete set: the SQL first, then `meta/0005_snapshot.json`
  (the 0004 snapshot with new ids, as 0002 did), then the journal entry last.
- `drizzle-kit generate` on a scratch copy says "No schema changes".
- Test: a fresh database with every migration, where every table in
  `public` must have `relrowsecurity` on. It failed on `auth_codes` before
  0005.
- `docs/02-schema.md` updated.

## S4: the settings never turn on the dev sign-in

**Fixed.**

- `loadConfig` always gives `devLoginEnabled: false`. `DEV_LOGIN_CODE` is
  ignored, even a short one (no start-up error). When the line is there,
  the API prints: "DEV_LOGIN_CODE is no longer used: the sign-in without a
  password is only for the tests now. You may delete that line from
  apps/api/.env."
- `isLoopbackHost` and the `devLoginCode` setting are gone. The tests turn
  the dev sign-in on by passing the flag to `createApp`
  (`startTestServer`), as before.
- As Garp suggested in case it stayed, `ensureDevUser` also raises
  `session_version` when it confirms a row from before accounts, so a
  token from before (version 0) stays refused.
- Docs: README (settings table, route 2, endpoints, the part B checklist
  note), `docs/01-structure.md` and `docs/04-local-and-deploy.md`.
- Tests:
  - every HOST with every DEV_LOGIN_CODE gives "off", plus the note;
  - an app built from those settings answers 404 on `/auth/dev-login`;
  - the session version goes up in the dev sign-in.

## Nits

- **N1 (my call): partly changed, the rest written down.**
  - The reset now checks the general password rules (with the typed email)
    before it looks the email up. A short password gets the same answer
    for any email, so the silent probe is gone. The rules that need the
    account (password equal to the username) still come after the lookup.
    Someone would need the right email and username pair to see a
    difference, so that stays.
  - Kept: `email_taken`, `username_taken` and `not_registered`. Sign-up and
    the hand-over of data from before accounts need them.
  - Kept: the PIN's "n tries left". It stops the owner locking themselves
    out by mistake. The fact it shows (this account has a PIN) also shows
    from the lock answer after 5 wrong PINs, and the lock caps guessing
    either way.
  - What may be revealed is now written in the README, under the endpoint
    table ("What the answers reveal").
- **N2: done.** README route 2 has a boxed warning:
  - passwords, PINs and codes cross the Wi-Fi unencrypted;
  - use it only at home or on your own hotspot;
  - give Nami a password used nowhere else;
  - prefer route 1.
- **N3: done.**
  - `apps/api/src/auth/limit.ts` limits each address to 60 calls to
    `/auth/*` per 10 minutes, kept in memory and cleared by a restart.
  - It is wired in `server.ts`; the tests leave it off unless a test asks
    for it.
  - The 429 says "Too many sign-in requests from this device. Wait n
    minutes, then try again."
  - README "Email setup at home" step 7 explains the limits that protect
    the email account.
  - I did not clear old unconfirmed sign-ups: they are reclaimed by a new
    sign-up with the same email, and an automatic delete of users is a
    bigger decision than a nit.
- **N4 (my call): kept at N=16384**, written down in `passwords.ts`.
  - N=131072 needs 128 MB per check, and several sign-ins at once could
    use a lot of the PC's memory.
  - A 6-digit PIN hash can be broken offline at any cost setting, so
    guarding the database file matters more.
  - The stored format keeps the parameters, so it can be raised later with
    a rehash at the next good sign-in.
- **N5: done.** Every link in the web menu closes the menu, also the page
  already open.
- **N6: done.** The leftover comment is deleted.

## My own check (code-review, medium) and what I changed

Seven findings. I checked each against the code: all real, all handled.
Findings 1, 3 and 4 have new tests in `review-stage4.test.ts`, each run on
the code before the change and failing there.

1. **Guesses at the same moment could pass the hour or day limit.**
   `useCode` read the window without a lock. Now the window check and
   taking the try happen in one transaction under the user's row lock.
   Test: 9 wrong this hour, then 5 guesses at once. Exactly 1 is checked
   and 4 get 429; on the old code all 5 were checked.
2. **Anyone who knows an email can block its reset for up to a day.**
   This is the trade-off of a limit per email, which S1 asked for. Kept, and:
   - the reset answer adds "If you did not ask for these codes, someone
     else did: your password and PIN still sign in as before.";
   - the README writes the trade-off down.

   The sign-up confirmation cannot be blocked this way, because its code
   tries need the sign-up password first (checked in `verifyEmail`).
3. **The reset's username rule answered before the code.** It now runs
   only after the right code (the new `whenRight` step in `useCode`). If it
   fails, the try is given back and the code still works. Test: a wrong code
   with password = username gets `code_wrong`. The right code gets the
   rule, and the same code then works with a proper password.
4. **The hour counted from when a code was made, not from its tries.** The
   window now counts a code's tries from its last possible try: when it was
   used or replaced, or else when it expired. That is never too few, so the
   wait can be up to 75 minutes; the messages say "about an hour". Old rows
   are deleted a day after they expire. Test: tries 14 minutes into a code
   still count 47 minutes later.
5. **Out-of-date comments** on resend and forgot. Updated: both can answer
   429 for a known email after earlier calls. Wrong codes already show that
   the account exists, so this reveals nothing new.
6. **The request-limit map** swept itself on every request once full. Now
   it sweeps at most once a minute, and starts over above 50,000 addresses.
7. **Out-of-date dev sign-in comment** in `users.ts`. Updated: tests only.

## Checks

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run` | 35 files, 457 tests pass |
| `NAMI_SIM_SEEDS=40` simulation | 41 pass |
| `npm run web:build` | OK |
| Bundle check (offline) | OK |
| Scan of both bundles (nodemailer, scrypt, createTransport, `DEV_LOGIN_CODE`, the limit) | nothing |

## For the user

Restart the API once more (Ctrl+C, then `npm run api`): migration 0005
switches on row-level security for the codes table. No data changes. If
`apps\api\.env` has a `DEV_LOGIN_CODE` line, you may delete it.

## Stage 4 polish (handed back together with these fixes)

Approved by the user at 10:58; the logo item was changed later the same
morning: the user's own picture replaces the original wave-and-coin design.

- **Sign-in screens** (web and phone) have no theme picker: they follow the
  device. The chosen theme applies once signed in (`shownThemeChoice`; web
  `index.html` script and `theme.tsx`; phone `App.tsx` with
  `showsSignedIn`).
- **Wallets:** the list, "By wallet" and "By type" fold and unfold by their
  titles, remembered per device under `nami.folds` (shared `folds.ts`; web
  `fold.tsx` in localStorage; phone in secure storage, saved in order).
- **Spacing:** a gap between the wallet cards (or "Show archived") and the
  charts on the web; the phone already had one.
- **Logo:** `apps/web/public/nami-original.png` is the user's picture,
  untouched. `npm run icons -w apps/mobile` (`scripts/make-icons.mjs` and
  `logo-image.mjs`, Node only) takes the white background away, trims it,
  and writes `nami.png`, the PNG favicons, the iPhone icon and the phone's
  icon, adaptive icon, splash picture and in-app logo.
- **APK:** `app.json` version 0.4.0, `android.versionCode` 1, the icons, and
  the local `plugins/with-plain-http.js` (plain http for the release APK).
  README "Build the APK at home" has the steps the user runs.
- **Splash screen:** not set. It needs the `expo-splash-screen` package,
  which is not installed (no installs without asking). The picture and the
  `app.json` entry are ready in README "The logo".

### My own checks (code-review, medium), twice

First review, on the polish: 9 findings, all real, all fixed:

- the README's PowerShell paths (ANDROID_HOME, keytool, gradle.properties);
- the gap after "Show archived";
- a heading inside a span in the fold title, and an empty card for a moment
  on opening;
- an id like "constructor" read as folded (`isFolded`);
- phone fold saves could finish out of order;
- the phone loading screen showed the device theme for a signed-in user;
- the web page-load script trusted the token without the saved user;
- the README Node version for the icon script (no longer needed: the script
  is plain JavaScript now).

Second review, on the logo change: 9 findings, 7 fixed:

- a relative picture path is read from the folder the command was typed in;
- separate grey or pale parts of a logo are kept, and only specks and very
  faint marks are dropped;
- the flood takes near-white only, so pale fills without an outline stay;
- the edge is un-mixed against the nearby logo colour, so solid colours
  stay solid and white inside a thin outline never becomes a hole;
- a new picture is fully processed before it replaces the kept original;
- PNG colour keys at 16 bits and low depths are read;
- the phone logo size test.

Two were not changed:

- **The logo in dark mode.** The black outlines blend into the dark
  background; the white and coloured parts still show. A faint light edge
  in dark mode would change the user's artwork, so it is the user's call.
- **The full-size `nami.png` on the web** (83 KB for a 26 to 44 px logo).
  It is fine for a local app, and the browser keeps it after the first load.

The picture was checked by eye on a light and a dark background: no white
halo, the white inside the skull, stripes, hand and jaw kept, and the faint
marks at the bottom right gone (they were nearly white in the file, at most
254 of 255).

### Checks after the fix round and the polish

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run` | 39 files, 493 tests pass |
| `NAMI_SIM_SEEDS=40` simulation | 41 pass |
| `npm run web:build` | OK |
| Bundle check (offline) | OK; Expo accepts the plugin entry |
| Scan of both bundles (nodemailer, scrypt, createTransport, `DEV_LOGIN_CODE`, the APK plugin, the icon script) | nothing |
| Expo prebuild, Gradle, an APK | not run here (the user builds at home) |

## Re-check fixes (RS1, RS2, RN1)

Garp's "Re-check and polish review" (`garp-stage4.md`) confirmed S1 to S4
and N1 to N6 and had no must-fix. This round fixes RS1, RS2 and RN1.

### RS1: someone who signs up first with your email can no longer block you for a day

**The problem.** Sign-up codes count against one window per email (S1: 10
wrong an hour, 20 a day), and the count rightly survives a new sign-up. So
someone who signed up first with your email, with a password of their own,
could use up that window with wrong codes, and your own sign-up was refused
for up to a day.

**What I did.** The PC that runs the API gets a window twice as large (20
an hour, 40 a day); every other device keeps S1 exactly as it was.

- Other devices add no try once the shared count reaches their limit (10
  an hour, 20 a day), so they can never use up the PC's second half: on
  the PC the owner always has at least 10 an hour and 20 a day left, even
  when someone else filled the window. Tries only age out of the window,
  they never move into it later (`lastTryAt` only moves earlier), so this
  holds at every moment.
- Every try still counts for every device, the PC's too, and the count
  never starts over (S1 intact).
- The 429 answer on other devices says so: for sign-up "If you did not try
  these codes, someone else did: on the PC that runs the API (its web app,
  or the phone on the USB cable) you can sign up now."; for reset the
  password-and-PIN line plus the same PC line. The PC is mentioned only
  where it helps: not on the PC itself, not when the PC's own window is
  full too, and not on an API without the PC rule (`isThisPc` not given,
  for example behind a proxy).
- "The PC" (`fromThisPc`, `apps/api/src/auth/limit.ts`) means all of: the
  socket's own address is loopback (another device cannot fake it, it is
  not a header); no proxy header; the request was sent to a loopback name
  (`localhost`, `127.x`, `[::1]`: a DNS-rebinding page names its own host);
  and an `Origin`, if any, is in the API's CORS list (Nami's web app).
  Browsers always send `Origin` on a cross-site POST and a page cannot
  change it, so a website open in the PC's browser counts as another
  device. The web app (default address `127.0.0.1:8787`) and the phone on
  the cable (`adb reverse`) count as the PC.
- Confirming a sign-up (`/auth/verify`) now checks the code first and
  the sign-up password only for the right code (through `useCode`'s
  `whenRight`, so a wrong password gives the try back and the code still
  works). Before, the password came first, and anyone could lock it with 5
  wrong passwords, no code needed, again every 15 minutes, which blocked
  the owner's confirmation on the PC too (my second review pass). Now
  someone without the code can neither lock the password nor guess it.
  The cost: wrong codes from anyone use up a code's own 5 tries; other
  devices stop at 20 a day, so at most 4 of the owner's codes a day, and
  the PC's own share is untouched.

**First version, changed after my own review.** My first version let the
PC skip the window altogether ("the PC holds the database and the code
outbox"). My code-review pass showed that was too open:

1. Any website in the PC's browser could send a `text/plain` POST
   (`readJson` does not check the content type, so there is no preflight)
   from loopback and guess reset codes with no per-email limit, about 7,000
   a day. Fixed by the `Origin` and `Host` checks above; tests show the
   attack is refused and fail without the rule.
2. With SMTP set, the PC does not see the codes, and another Windows
   account on the same PC reaches `127.0.0.1` without being able to read
   the user's data folder.
3. Every app on a phone using `adb reverse` reaches the API from loopback.

Points 2 and 3 are why the PC now has a larger window instead of none:
anyone else on the PC or the cabled phone gets at most 40 wrong codes a day
for an email, not an unlimited number.

**Other options, and why not.**

- A budget per sign-up password (tries made with the other person's
  password do not count against yours): they could sign up again with a
  new password for a fresh budget each time, which reopens S1.
- A longer, unguessable code once the window is full: sound, but it
  changes the code fields in both apps and the email text; too big for
  this round.
- Only the answer's hint and a README correction (the fallback in the
  brief): it leaves the owner blocked for a day, so I took it only as part
  of the fix.

**What stays a trade-off** (README "Limits on `/auth`"): on the Wi-Fi route
someone who knows an email can still block that email's sign-up or reset on
other devices for up to a day; the PC always works, and password and PIN
sign-in always work. Anyone else on the PC itself, or another app on the
cabled phone, shares the PC's window and could fill it too; that needs
someone on your own PC or phone.

**Tests** (`apps/api/test/recheck-stage4.test.ts`, 12):

- sign-up: someone else signs up first and fills the window (its last
  wrong try already points to the PC); the owner is refused on another
  device with the PC hint ("enter your code now, or sign up again" for a
  code typed in), signs up and confirms on the PC; the other device still
  gets no new code and no try (the count did not start over), and on the
  PC the other password no longer confirms anything, even with the right
  code;
- no lock without the code: 5 guessed codes with wrong passwords from
  another device are wrong codes, not wrong passwords; the owner gets a
  new code on the PC and confirms;
- reset: the window filled from another device; on the PC a new code
  works, a wrong try says "4 tries left", the reset works;
- the PC has a limit: 20 more wrong codes on the PC reach its 40, then the
  PC is refused too, and other devices stay refused; neither answer points
  to the PC any more;
- an API without the PC rule never mentions the PC, also not on the last
  wrong try;
- `fromThisPc`: loopback addresses yes; other addresses, odd strings and no
  socket no; any proxy header no; non-loopback host names no; another
  site's `Origin` (also `null` and look-alikes) no, Nami's web app yes;
- through the app with a real loopback socket: another site's `text/plain`
  POST gets 429, Nami's web app gets 201; `server.ts` passes the CORS list.

Checked both ways: with no request counted as the PC, the three flow tests
that use the PC fail (the owner on the PC gets 429); with the `Origin` rule
switched off, the two browser tests fail; with the password checked before
the code again, the lock test and the sign-up test fail. Each file was
restored from a copy and checked by checksum.

**Still open, for a decision (older than this round, not changed).** A new
sign-up with the same email, from any device, replaces one still waiting
for its code; that is how the real owner takes an email back. So someone on
the Wi-Fi route could sign up again with your email once a minute, without
any wrong code, and keep cancelling your code; you would have about a
minute to type each one. Two ways to close it, both bigger than this round:

1. Remember where a code was asked for (a new column on `auth_codes`,
   additive migration), and let other devices not replace a sign-up made
   on the PC while its code is valid (15 minutes).
2. Without a migration: no device but the PC may replace a sign-up whose
   code is still valid. Simpler, but the owner who signs up again on the
   phone within 15 minutes (for example after a typo in the password)
   would have to wait or use the PC.

The README says this under "Limits on `/auth`" ("Still open").

### RS2: Expo's usage data off before every direct Expo command

- README "Build the APK at home": a short paragraph explains it, and both
  command blocks that run Expo directly (`npx expo prebuild`, and
  `.\gradlew assembleRelease`, whose release build runs Expo's bundler)
  now start with `$env:EXPO_NO_TELEMETRY = '1'`. The network stays on
  (prebuild downloads Expo's Android template); only the usage data is off.
- "Update it later" now says to run those two blocks again, first line
  included, instead of repeating the commands without it.
- `docs/04-local-and-deploy.md`: the local Gradle row names the setting,
  and the EAS steps say to set it too (whether `eas-cli` honours it is
  marked "to verify"; that route uploads the source to Expo anyway).
- Test (`apps/mobile/test/polish-phone.test.ts`): every README command block
  with `npx expo` or `gradlew` starts with that line.

### RN1: no Android backups

- `apps/mobile/app.json`: `"allowBackup": false` under `android`, so the
  phone's money database never goes into the phone's cloud backup.
- README, after "Use it": the data lives on the laptop's API and syncs
  back after a reinstall; changes not yet synced are lost on uninstall, so
  sync first. The prebuild bullet lists "no backups" among what it takes
  from `app.json`.
- Test (`polish-phone.test.ts`): `app.android.allowBackup` is `false`.

### My own checks on this round (code-review, medium), twice

**First pass** (on my first version, where the PC skipped the window):

| Finding | What I did |
|---|---|
| Any website in the PC's browser counted as the PC (`text/plain` POST, no preflight) | `Origin` check against the CORS list, and the `Host` check against DNS rebinding |
| With SMTP, the PC does not see the codes; other Windows accounts on the PC reach loopback | The PC gets a larger window instead of none |
| Every app on a phone using `adb reverse` counts as the PC | Same; documented in the README |
| The README said the limit does not apply on the PC | Reworded: twice as high, and PC tries count for every device |
| A hosted API would point users to a PC | The hint needs the PC rule; the v1 accounts never run hosted (`config.ts` allows them only in development or test), and docs/04 says to leave `isThisPc` out behind a proxy |
| The web app at the PC's Wi-Fi address is not the PC | Documented (the default address is) |
| The EAS steps in docs/04 had no usage-data line | Added |

**Second pass** (on the reworked version):

| Finding | What I did |
|---|---|
| 5 wrong passwords at `/auth/verify` locked the confirmation, also on the PC, again and again | Code first, password only for the right code (above) |
| Signing up again replaces a waiting sign-up, with no wrong code | Older than this round; "Still open" above, with two options |
| The hint pointed to the PC when the PC's own window was full too | Fixed (I had already changed it while the pass ran); the test compares the messages |
| On a hosted API the PC hint would show | As above: the v1 accounts never run hosted |
| The last wrong try (the one that fills the window) had no PC line | Added: "Or, on the PC ... " |
| For a code typed in, "sign up now" was the wrong advice | Now "enter your code now, or sign up again"; "sign up now" stays for asking for a code |

The pass confirmed: other devices can never use up the PC's share, and the
`Host` check is sound with the installed `@hono/node-server` (it builds the
request URL from the Host header).

**Not changed, as follow-ups (both older than this round):**

- `readJson` does not insist on `application/json`, so any website can
  send a plain POST to the API on the PC (the browser does not read the
  answer). The PC rule no longer trusts those, but they still count
  against the per-device limit (60 per 10 minutes on `/auth`), so a page
  open for a while could slow the web app's own sign-in. Insisting on JSON
  would make the browser ask first, and the CORS list would refuse.
- Asking for a new reset code (`/auth/forgot`) needs no password and
  replaces the older code, so someone on another device could do it once a
  minute and cancel the owner's newest code (the owner still gets each new
  one by email or in the outbox).

### Checks after the re-check fixes

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run` | 40 files, 507 tests pass (493 before, 12 RS1, 2 RS2 and RN1) |
| `NAMI_SIM_SEEDS=40` simulation | 41 pass |
| `npm run web:build` | OK |
| Bundle check (offline, usage data off) | OK |
| Scan of both bundles (nodemailer, scrypt, createTransport, `DEV_LOGIN_CODE`, the proxy headers, `fromThisPc`, the APK plugin, the icon script) | nothing |
| No migration in this round | the API only needs a restart to load the new code |
| Expo prebuild, Gradle, an APK | not run here (the user builds at home) |

## Re-check 2 fixes (RN2, RN3, RN4)

Garp's "Re-check 2" found RS1, RS2 and RN1 fixed, with no must-fix and no
should-fix. This round fixes his three minor items. The open decisions
(the sign-up replacement options, the dark-mode logo edge, the splash
package, Transactions paging) are not part of it.

### RN2: web pages of other sites get nothing, not even a share of the PC's limit

- **`apps/api/src/app.ts`:** the first middleware, before CORS and the
  `/auth` limit, answers `403 forbidden_origin` ("Web pages of this site
  may not use the Nami API.") to any request whose `Origin` is present and
  not in `CORS_ORIGINS`. A browser always sends `Origin` on a cross-site
  request and a page cannot change it; the phone app and command-line
  tools send none. Nothing a page of another site could use before is
  lost: CORS already hid every answer from it. Covers every route, also a
  foreign preflight (403, no CORS headers) and `/health` (opening
  `/health` in the address bar sends no `Origin`, so that still works).
- **The /auth limit counts POSTs only** (found while re-reading the gate):
  a page can load an image from `http://127.0.0.1:8787/auth/...`, and such a
  plain GET carries no `Origin`, so it passed the gate and counted against
  the PC's shared limit. Every `/auth` endpoint is a POST, and every POST
  from a browser carries an `Origin` (at worst `null`, which is refused).
- **`packages/shared/src/sync/protocol.ts`:** the new `ErrorCode`
  `forbidden_origin` (additive; the apps never get it).
- **`apps/api/src/errors.ts`:** `readJson` insists on
  `Content-Type: application/json` (a charset is fine), on every route,
  not only `/auth`: it is the one body reader, and every caller already
  sends it (the web client `apps/web/src/api/client.ts:73`, the phone
  client `apps/mobile/src/sync/api.ts:81`, the test helper). With it, a
  browser must ask before any cross-site POST, and the CORS list says no.
  A second wall behind the `Origin` check. Answer:
  `400 bad_request` "Send the body as JSON (Content-Type:
  application/json)".
- **README:** the three sentences Garp listed (461-463, 469, and the PC
  share: now "keep a share of their own", with its own limit that someone
  on the PC could use up; "only a program on the PC or an app on the cabled
  phone"), a "Web pages" rule under "Limits on `/auth`", the shared count
  for everything on the PC, and the `CORS_ORIGINS` settings row.
- **Docs:** `docs/03-sync.md` lists `403 forbidden_origin`;
  `docs/04-local-and-deploy.md` notes that a web app served by the API
  itself needs its own address in `CORS_ORIGINS` (browsers send `Origin`
  on its POSTs too).

### RN3: the confirm step confirms only the sign-up it checked

- **`apps/api/src/auth/accounts.ts`:** `verifyEmail` now ends with
  `confirmSignUp(deps, userId, checkedHash)`. Its update needs the same id,
  a row that is still unconfirmed, and the password hash the password was
  checked against. A sign-up again with the same email that lands after
  the code was used has a new hash (every hash has its own salt), so it is
  not confirmed with the other person's password: the answer is
  `code_expired`, as for any replaced code, and the account stays
  unconfirmed. I chose the `where` conditions over one transaction: they
  close the gap without reshaping `useCode`.
- `confirmSignUp` is exported for the test, which makes the race exact
  instead of timing-based: it takes the record verify would have checked,
  lets a second sign-up replace it, and then confirms.

### RN4: README "Build" says where to run it

- "**Build** (in PowerShell, in the Nami folder):", like the prebuild
  block.
- Test (`polish-phone.test.ts`): every README command block that starts
  with `cd apps\...` is introduced with "in the Nami folder".

### Tests

New `apps/api/test/recheck2-stage4.test.ts` (7):

- a page of another site gets `403 forbidden_origin` six times over a limit
  of 3 (also `null`, `localhost:3000` and a look-alike of the web app's
  address, and on `/health`); the web app and a caller without `Origin`
  then still get through, so the page used up none of the limit;
- six plain GETs to `/auth/...` with no `Origin` (404) leave the whole
  limit for the next POST;
- the CORS answer for the web app is unchanged, and a foreign preflight
  gets 403 with no CORS header;
- `text/plain` and a missing content type get 400; `application/json;
  charset=utf-8` works;
- both apps send the JSON content type with every body (source check);
- RN3: `verifyEmail` confirms with the hash its password check used (a
  guard against a later change that reads the hash again);
- RN3: a sign-up replaced between the check and the confirm is not
  confirmed (`code_expired`, neither password signs in); the sign-up that
  is really there confirms, once.

Changed: in `recheck-stage4.test.ts` the browser test now expects `403
forbidden_origin` for the other site's page (before: 429 as another
device). `fromThisPc` still refuses such pages; its unit tests are
unchanged.

Checked both ways: with the three fixes removed (the `Origin` check, the
JSON rule, the confirm conditions), the four tests for them fail; the
source check of the apps passes either way. With the limit counting every
method again, the GET test fails. Each file was restored from a copy and
checked by checksum.

### My own check on this round (code-review, medium)

Nothing breaks either app: both send the JSON content type with every
body, the web app's origin is in the default list, React Native's fetch
sends no `Origin` (not tried on a phone here), the web app's preflight is
unchanged, `/health` typed into the address bar sends no `Origin`, and
`confirmSignUp` is one atomic update. Four nits:

| Finding | What I did |
|---|---|
| "403 for every request" was too strong: a plain load such as an image carries no `Origin`, gets through (unreadable) and reaches `/health` or a 404 | Wording fixed in the README (settings row, "Web pages") and the `app.ts` comment. Such loads also no longer count against the `/auth` limit (POSTs only, above) |
| A web app opened at an address missing from `CORS_ORIGINS` sees the 403 as "cannot reach the API" (the browser hides it) | README "Web pages": open the web app at `localhost:5173` or `127.0.0.1:5173`, and why it would say that elsewhere |
| The RN3 test calls `confirmSignUp` directly, so a later change to `verifyEmail` could reopen the gap unseen | Added a guard test: `verifyEmail` loads the user once and confirms with that same hash |
| `checkUserPassword` counts and locks password tries by id only, so in the same millisecond gap (a new sign-up landing between the code check and the password check) the code holder's password tries could land on the new sign-up's row: at most a 15-minute lock on it, or its count reset | **Not changed.** It is the shared sign-in check (sign-in, set PIN, remove PIN, confirm). The fix is to add `password_hash = the checked hash` to its four updates and to answer "wrong password" when the hash changed. That changes every sign-in path, so it is better as its own small round with tests. A follow-up for Wilms and Garp |

### Checks after the re-check 2 fixes

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx vitest run` | 41 files, 515 tests pass (507 before, 7 re-check 2, 1 README folder test) |
| `NAMI_SIM_SEEDS=40` simulation | 41 pass |
| `npm run web:build` | OK |
| Bundle check (offline, usage data off) | OK |
| Scan of both bundles (nodemailer, scrypt, createTransport, `DEV_LOGIN_CODE`, the proxy headers, `fromThisPc`, the APK plugin, the icon script) | nothing |
| No migration in this round | the API only needs a restart to load the new code |
