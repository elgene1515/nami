# Garp's review: stage 4 (part A and part B)

2026-12-23, about 10:45. Read-only review of the stage 4 code (shared,
API, web, phone, README, docs). I made no code changes and wrote only this
file.

## Verdict

**No must-fix. Fix S1 to S4 before part B is called done. Part A is OK.**

- Part A (menus, Home, charts, filters, search, wallet number, design
  tokens) is correct. I found two small nits.
- Part B (accounts) is careful work:
  - signing up again cannot take over an account;
  - every sign-in token from before a sign-up, confirm or reset stops working;
  - the lock counters hold when many tries arrive at the same time;
  - nothing secret is returned or logged.
- Four gaps are left, all about recovery or abuse over time:
  - S1: an attacker can keep asking for new reset codes and guessing them;
  - S2: a password reset does not remove a PIN;
  - S3: the new codes table has no row-level security;
  - S4: a passwordless dev sign-in can still be switched on outside the tests.

Checks: `npm run typecheck` exit 0; `npm test` 34 files, 445 tests passed
(10:43, 55 s).

## Findings

### S1 (should-fix): email codes can be guessed again and again, with no limit over time

- Where:
  - `apps/api/src/auth/accounts.ts:110-129` (`saveCode` deletes the older
    codes, and their try counts with them);
  - `:135-165` (`useCode`);
  - `:340` (resend);
  - `:359` (forgot);
  - limits in `packages/shared/src/account.ts:25-27`.
- What is wrong: each code allows 5 tries, and a new code can be had once a
  minute. Nothing counts wrong tries across codes. So anyone who can reach
  the API can make about 5 guesses a minute for as long as they like.
- How it fails:
  - That is about 7,200 guesses a day against 1,000,000 possible codes:
    roughly a 0.7 % chance per day, about 20 % over a month.
  - `/auth/forgot` plus `/auth/reset` on a confirmed account. A right guess
    sets the attacker's password and signs the owner out everywhere: a full
    takeover.
  - The same works on `/auth/verify` for a sign-up the attacker made on
    someone else's email. With a demo row from before accounts, that takes
    the demo data.
  - Each new code sends one email, so the owner would see a flood of codes.
    It still has no hard stop.
  - The risk is low today (loopback, or home Wi-Fi only). It is a real
    takeover path once the API is reachable by others.
- Suggested fix: count wrong code tries per user and purpose over a longer
  window. For example, after 10 wrong codes in an hour (or 20 in a day),
  send no new code for that user and purpose until the window ends, and say
  so. One way: keep the old `auth_codes` rows, marked as replaced instead of
  deleted, and add up their `tries` for the window. Another way: put the
  counter on `app_users`, which needs migration 0005 (0004 stays as it is).
- Test: 3 codes in a row with 5 wrong tries each. The next forgot or resend
  gets refused, and the right code of a later code is not accepted inside
  the window.

### S2 (should-fix): a password reset keeps the PIN, so it does not lock out someone who set one

- Where:
  - `apps/api/src/auth/accounts.ts:378-390`: reset sets the new password,
    the counters and `session_version`, but not `pin_hash`;
  - the PIN sign-in at `:490-515` then issues a fresh token.
- What is wrong: "Forgot password" is the only way to recover an account,
  and the page says other devices are signed out. But a PIN set by someone
  who knew the old password still works after the reset.
- How it fails:
  1. An attacker who learned the password sets their own PIN (or changes
     the owner's).
  2. The owner resets the password: the attacker's tokens stop working.
  3. The attacker signs in again with the PIN and gets a new valid token.
- Suggested fix: clear `pin_hash` in `resetPassword`, together with
  `pin_failures` and `pin_locked_at`, and tell the user in the reset answer
  or in Settings to set up a PIN again. Update the test "a reset code sets a
  new password, unlocks both, and signs out every other device" to expect
  `has_pin: false`. Also add a test: a PIN set before a reset no longer
  signs in.

### S3 (should-fix): the new `auth_codes` table has no row-level security

- Where:
  - `apps/api/drizzle/0004_accounts.sql:2-13` creates `auth_codes` with no
    `ENABLE ROW LEVEL SECURITY`;
  - the rule is in `docs/02-schema.md:825-829` ("turns on row-level
    security for every table ... on Supabase it closes the public REST
    access").
- What is wrong: every other table has it, from 0001. Nothing changes on
  PGlite. But on the planned Supabase database, a table without row-level
  security in the public schema is open to the public REST API. That
  exposes code hashes and user ids, and could allow resetting `tries` or
  deleting rows.
- Suggested fix: migration 0005 (custom) with
  `ALTER TABLE auth_codes ENABLE ROW LEVEL SECURITY;`. Add a test that
  every table in the `public` schema has `relrowsecurity` on, so the next
  new table cannot miss it.

### S4 (should-fix, low risk): the dev sign-in without a password can still be turned on outside the tests

- Where:
  - `apps/api/src/config.ts:85-92, 104-105`: on when `HOST` is this PC and
    `DEV_LOGIN_CODE` is set;
  - `apps/api/src/app.ts:109-119`;
  - `apps/api/src/auth/users.ts:78-80`.
- What is wrong: the goal says the dev sign-in "must never be a way in
  without a password". With the setting on, `POST /auth/dev-login` (code
  only) still opens:
  - any row that has no password: demo rows not yet signed up again;
  - new emails, which it creates as confirmed without a code.
- Two details make it worse:
  - The stage 3 README asked for `DEV_LOGIN_CODE` in `apps/api/.env` for
    the Wi-Fi route. Its "Afterwards" step only removes `HOST`. So a
    leftover line quietly turns the dev sign-in on as soon as `HOST` is
    back to this PC (the API does print a line about it).
  - `ensureDevUser` marks a demo row confirmed without raising
    `session_version` (`users.ts:79`). Every token issued for that user
    before accounts (version 0, valid up to 30 days) then works again.
- Suggested fix:
  - Let `loadConfig` never turn it on: `devLoginEnabled: false`, with
    `DEV_LOGIN_CODE` ignored or refused with a clear message. The tests
    already pass `devLoginEnabled` to `createApp` directly.
  - Update `config-schema.test.ts` and the README settings table to match.
  - If it stays: raise `session_version` in `ensureDevUser` when it
    confirms a row.

### N1 (nit): account answers still show which emails, usernames and PINs exist

- Where: `apps/api/src/auth/accounts.ts`:
  - `:251-253` (`email_taken`);
  - `:204` (`username_taken`);
  - `:476-480` (`not_registered`);
  - `:512` ("Wrong PIN. n tries left") compared with `:492` (generic);
  - `:373-375` (reset checks the new password before the code).
- What it means:
  - `resend` and `forgot` try hard to answer the same either way. Other
    answers still reveal existence, so that effort hides little.
  - The reset one is a silent probe that sends no email. A short password
    gets "Check the new password" for an existing account and
    `code_expired` for an unknown one.
- Suggestion: choose and write down what may be revealed (sign-up saying
  "taken" is common). At least check the reset code before the password
  rules, and give the PIN path one message.

### N2 (nit): README route 2 does not say that passwords cross the Wi-Fi unencrypted

- Where: `README.md:257-283`.
- What is wrong: the phone talks to `http://192.168...:8787`. Passwords,
  PINs and codes travel as plain HTTP on the home network. Route 1 (cable)
  does not have this problem.
- Suggestion: add one line to route 2:
  - the sign-in is not encrypted on the Wi-Fi;
  - use a Nami password you use nowhere else;
  - prefer route 1.

### N3 (nit): no request limit on `/auth/*`

- Where: `apps/api/src/app.ts:105` and the handlers in `accounts.ts`.
- Each call can cost a full scrypt check (16 MB).
- With SMTP set up and `HOST=0.0.0.0`, any device on the network can make
  the API send emails through the user's mail account: once a minute per
  address, with no cap on how many addresses.
- Unconfirmed sign-ups stay in `app_users` for good.
- Suggestion: a small in-memory limit per IP for `/auth/*`, and a note in
  "Email setup at home". Optionally, clear unconfirmed sign-ups after some
  days.

### N4 (nit): the scrypt cost is the minimum

- Where: `apps/api/src/auth/passwords.ts:6-12`.
- What it means: N=16384, r=8, p=1 is Node's default and the old minimum.
  Current advice is N=131072 (128 MB, so `MAX_MEMORY` must rise). The
  stored format keeps the parameters, so this can be raised later, with a
  rehash at the next good sign-in.
- Not urgent for a PC-only app. A 6-digit PIN hash can be broken offline
  at any cost setting anyway, so the database file itself is what needs
  guarding.

### N5 (nit): on the web, tapping the page you are on leaves the menu open

- Where: `apps/web/src/App.tsx:188` (the menu closes only when the route
  changes) and `:290` (drawer links).
- What happens: the same `#/home` does not fire `hashchange`, so the
  drawer stays open.
- Suggestion: also close on click of any drawer link (`onClick={onClose}`).

### N6 (nit): a leftover doc comment

- Where: `apps/web/src/api/client.ts:143`.
- What is wrong: "The emailed code confirms the email and signs in." sits
  above the new comment for `verifyEmail` and no longer fits (the password
  is needed too). Delete it.

## Checked and OK

**1. Account security**

- Signing up again with an email waiting for its code:
  - The overwrite is allowed. Confirming needs the code **and** the latest
    sign-up password (`accounts.ts:295-322`), so the owner's code cannot
    confirm someone else's sign-up.
  - A confirmed account that has a password answers 409.
  - Each sign-up raises `session_version` and drops the older codes.
  - Wrong passwords at confirm count toward the 15-minute lock, and they
    do not use up the code.
- Confirm (verify):
  - An unknown email, an already confirmed one, or a row from before
    accounts gets the same `code_expired`, after the same scrypt time.
- Reset:
  - Needs the code. It raises `session_version`, which ends the other
    devices' tokens, and unlocks both password and PIN (see S2 for the PIN
    itself).
- Tokens:
  - `requireUser` (`app.ts:123-133`) needs a confirmed user and the same
    session version.
  - Sign-up, confirm and reset all raise the version.
  - Tokens from before accounts are refused, because 0004 leaves
    `email_verified_at` empty. The migration test checks this.
- Dev sign-in:
  - Answers 404 unless turned on.
  - When on: compares the code in constant time (sha256 and
    `timingSafeEqual`) and refuses emails that have a password
    (`users.ts:77`).
  - Not offered by either app. Only the client method stays, for tests.
- Username:
  - Kept in lower case, and may not contain `@`, so email and username
    never mix up (`account.ts:35, 147`). 0004 adds a unique constraint and
    a CHECK.
  - A confirmed account keeps its name. Two sign-ups at the same moment get
    a clear 409.
- Counters:
  - Password: 5 tries, then a 15-minute lock.
  - PIN: 5 tries, then locked until the next password check.
  - Codes: 5 tries per code, a 15-minute expiry, a new code at most once a
    minute (under a row lock).
  - Every try is taken by a conditional UPDATE before the hash check, so
    parallel tries cannot pass a limit. Tests cover this.
- Hashing:
  - scrypt with a 16-byte random salt and a 32-byte key, parameters stored,
    NFC normalization.
  - `timingSafeEqual` after a length check. `dummyVerify` covers unknown
    users and unreadable hashes.
  - Passwords, PINs and codes are stored only as hashes. Codes come from
    `crypto.randomInt`.
- Nothing secret goes out:
  - `toAccountUser` drops hashes and counters.
  - `CodeSent` carries only the email and the delivery kind.
  - `sendCode` logs only the mail error's message, never the code.
  - `server.ts` prints the host and outbox folder, not SMTP values. Config
    errors do not echo SMTP values.
- SMTP:
  - nodemailer is loaded only when `SMTP_HOST` is set.
  - `requireTLS` is on for port 587.
  - Made-up addresses always go to the outbox.
  - `MAIL_FROM` must be one line, and `to` is a checked email.
- Bundles:
  - The web, phone and shared sources contain no `nodemailer`,
    `node:crypto`, `process.env` or SMTP names. The web reads only
    `VITE_API_URL`.
  - I checked this by searching the source. I did not run a build or a
    bundle check.
- The sign-up password stays only in screen memory, for the confirm and PIN
  steps (web and phone). Stored sign-ins hold only the token and the user:
  `localStorage` on the web, SecureStore on the phone.

**2. The demo data hand-over and the migrations**

- Signing up over an old row keeps that row's id (`accounts.ts:263`).
- New accounts get `devUserId(email)`, the same id the dev sign-in made.
- The phone opens `nami-<id>.db`, so the data and any unsynced changes are
  there.
- The test "migration 0004 keeps a stage-3 user and data":
  1. runs migrations 0000 to 0003 and saves a user and a wallet;
  2. runs 0004;
  3. signs up with the same email and confirms;
  4. finds the same id and wallet, with the number.
- Migration 0003 is only `ADD COLUMN` (nullable) plus a CHECK that an
  empty value passes.
- Migration 0004 is only additive:
  - a new table;
  - nullable or defaulted columns;
  - a UNIQUE constraint on a username column that starts empty;
  - CHECKs that the defaults pass.
- Phone migration 0001 is a single `ADD`. All are safe on an existing
  database.

**3. Wallet number sync**

- `account_number` is an M field (not in `DISPLAY_FIELDS`), so changes on
  two devices give an `edit_edit` issue. A change to the name on one device
  and the number on the other merges. Tests cover both.
- `CREATE_DEFAULTS` gives null, so schema-1 creates still work, and
  `MIN_SCHEMA_VERSION` stays 1.
- The server checks the number with zod (trim, 1 to 40, letters, digits,
  spaces and dashes) and a DB CHECK.
- The forms clear the number when the kind becomes cash or other.
- Masking shows "•••• " and the last 4 characters; 4 or fewer show dots
  only. The eye is per wallet and never stored.
- Limit of the evidence: the schema-1 test shows only the server side. No
  stage 3 phone build exists to test against.

**4. Analytics sums**

- `add` and `exactSum` refuse totals past the safe integer range, and the
  screens show "too large".
- Home donut (`allocation`):
  - a wallet below zero and the money still owed on borrowed loans go to
    "What you owe";
  - money lent out is something you have;
  - a stash counts once, up to its wallet's balance;
  - net = have minus owe.
- Archived wallets, loans and stashes are left out:
  - web: `Home.tsx:49`, `Loans.tsx:46`, `Stashes.tsx:30`, `Wallets.tsx:27`;
  - phone: the `walletsView`, `loansView` and `stashesView` defaults.
- `fold` keeps the top 5 and adds the rest exactly as "Other (n)".
- `donutArcs` draws a full ring for a single slice.
- `flowRows` on the phone matches `/api/summary`: income and expenses only,
  deleted rows left out. The SQL uses parameters only.

**5. Menus, filters and search**

- Web menu:
  - The drawer shows below 640 px (`styles.css:862-872`).
  - Escape and the backdrop close it, and focus moves in once.
- Phone menu:
  - A Modal with `onRequestClose` (Android back).
  - Detail screens show Back instead.
  - Sign out asks first.
- Dates: `periodRange` handles year, month, day and a range with an open
  end, and refuses "from" after "to".
- Search:
  - Plain text matching in JavaScript; no query is built from the typed
    text.
  - The phone's date filters use drizzle `sql` parameters.
  - The web says when its 1,000-row limit cuts the list.

**6. README**

- "Email setup at home":
  - uses an app password, not the account password;
  - port 587 with `false`, or 465 with `true`;
  - says to put nothing in `apps/web`.
- `.gitignore` covers `.env` and `.env.*` (lines 5-8) and the dev outbox
  (line 14).
- `DEV_LOGIN_CODE` says "Leave it empty", and route 2 says to delete an old
  line.
- The PowerShell example reads the password at a prompt, so it stays out of
  the command history.
- The part B checklist matches the code: messages, locks and codes.

**Earlier nits RN1 to RN4: handled**

- `push.ts:67` (no seq test, with a comment);
- `SyncIssues.tsx:82` ("This phone also deleted it");
- README firewall hint and the narrower clean-up;
- `session.ts:6`.

## How I checked

- I read the stage 4 files, each finding checked against the code:
  - shared: account, analytics, design, entities, forms, sync fields;
  - API: auth, mail, config, app, server, read routes, schema, migrations
    0003 and 0004, account and stage 4 tests;
  - web: Auth, Settings, App, Home, Transactions, Wallets, client and
    session;
  - phone: SignIn, AppContext, App, Home, Transactions, Wallets, Stashes,
    Loans, queries, migrations;
  - the README, and `docs/progress.md` for the list of changed files.
- I ran `npm run typecheck` (exit 0) and `npm test` (34 files, 445 tests
  passed). The tests use only in-memory PGlite and SQLite.
- Not done, as the brief said:
  - no `.env*` file opened;
  - no server, build or bundle check;
  - no git;
  - `apps/api/.data` and `apps/api/dev-outbox` not opened;
  - no network, no email.
- The `code-review` skill was not run: it works on a git diff, and git is
  not used here. Judai's notes files were not read, so this check stays
  independent.

## Re-check and polish review (2026-12-23, about 12:10)

Read-only, like the first review. I read only the file lists in
`docs/progress.md`, not Judai's replies.

### Verdict

**S1 to S4 and the nits are fixed. Two new should-fixes (both small), one
nit. No must-fix.**

- **RS1:** the new code limit now lets someone block another person's
  sign-up for up to a day, and the README says that cannot happen.
- **RS2:** the APK steps run Expo's command line without the "telemetry
  off" setting, so it may send usage data to Expo.
- **RN1 (nit):** the APK may let Android back up the money database.
- Everything else in the polish is OK.

Checks: `npm run typecheck` exit 0; `npm test` 39 files, 493 tests passed
(12:05, 56 s).

### The first review's findings

- **S1: fixed.**
  - Wrong code tries are counted per user and purpose, over the last hour
    (10) and the last day (20), across every code
    (`accounts.ts:125-139`).
  - A replaced code is marked used and kept for a day, so its wrong tries
    still count (`:175-176`). Only rows past their day are deleted.
  - The right try is given back, so it never counts as wrong (`:237, 246`).
  - The window check and the try happen together under the user's row lock
    (`:203-222`). `saveCode` takes the same lock, so guesses sent at the
    same moment cannot pass the limit. A test covers this.
  - A code's tries count until its last possible try (used or expired),
    never too early.
  - The user is the email (one row per email), and signing up again keeps
    the row id, so a new sign-up does not wipe the count.
  - The only other delete is the unsent code after a failed email. It has
    no tries, so the count is safe.
  - Result: at most 20 guesses a day, about 0.7 % chance a year.
- **S2: fixed.**
  - The reset clears `pin_hash`, `pin_failures` and `pin_locked_at`, and
    raises the session version (`accounts.ts:480-497`).
  - The answer says `pin_removed`. Both apps then show "Your PIN was
    removed with the password reset" and offer a new PIN
    (`web Auth.tsx:490-493, 615-619`; `phone SignIn.tsx:477-480, 591-595`).
  - Other places checked:
    - signing up again also clears the PIN;
    - a request already in flight with an old token cannot set a PIN,
      because setting a PIN needs the password, and the password changed.
- **S3: fixed.**
  - Migration 0005 is additive: one `ENABLE ROW LEVEL SECURITY` on
    `auth_codes`, with its snapshot and a journal entry dated after 0004.
  - A test checks that every table in `public` has row-level security on
    (`review-stage4.test.ts:200-209`).
- **S4: fixed.**
  - `loadConfig` returns `devLoginEnabled: false` (the type is the literal
    `false`). A leftover `DEV_LOGIN_CODE` only prints a note
    (`config.ts:29, 79-81, 93`).
  - `server.ts` passes no code. Only the tests switch it on, through
    `createApp`.
  - `ensureDevUser` now raises the session version when it confirms an old
    row (`users.ts:80-82`).
- **N1:** decided and written in the README ("What the answers reveal").
  The reset now checks the password rules before it looks the email up
  (`accounts.ts:467-473`), so it is no longer a silent probe.
- **N2: done.** The route 2 table says the sign-in crosses the Wi-Fi
  unencrypted (`README.md:194`).
- **N3: done.** `auth/limit.ts` allows 60 calls per address in 10 minutes
  on `/auth/*`.
  - It uses the socket's address, not a header that a caller could fake.
  - It runs after CORS, so the browser's preflight requests do not count.
  - Nothing polls `/auth`; `/health` is outside it.
  - The web, the phone over the cable and PowerShell share one
    `127.0.0.1` bucket. That is still plenty for the README checklists.
  - A device that changes its address can get around it. That only matters
    for flooding: the per-email limits still hold.
- **N4:** decided (cost kept, note in `passwords.ts:6-10`). Fine for now.
- **N5: done.** Every drawer link closes the menu (`App.tsx:296, 302, 307`).
- **N6: done.**

### New findings

#### RS1 (should-fix, small): someone who signs up first with your email can block your own sign-up for up to a day, and the README says this cannot happen

- Where:
  - `apps/api/src/auth/accounts.ts:362-363` (sign-up checks the code
    window and refuses);
  - `:125-139` (the window counts per user);
  - `:149-153` (the "someone else did it" hint is only for reset);
  - `README.md:443-445` ("The sign-up confirmation cannot be blocked this
    way: its code tries need the sign-up password first").
- How it fails:
  1. An attacker signs up with your email and their own password.
  2. They make 20 wrong confirm tries. They have the sign-up password, so
     the tries count.
  3. You sign up with your email. Your sign-up keeps the same user row, so
     `saveCode` sees a full window and answers 429: "Too many wrong codes
     for this email in the last day. Wait a day".
  4. This can be repeated every day. It also blocks the demo hand-over for
     that email.
- Before the fix round, your sign-up simply replaced theirs. This is a
  denial of service, not a takeover. It needs the API to be reachable (the
  home Wi-Fi route).
- The count cannot simply restart on a new sign-up: then the attacker could
  restart it too, and S1 would be open again for confirming.
- Suggested fix:
  - Correct the README sentence. Name it as the same trade-off as the
    reset.
  - Give the sign-up answer the same "If you did not ask for these codes,
    someone else did" hint.
  - Optionally say what to do: wait, or sign up from the PC.

#### RS2 (should-fix): the APK steps run Expo's command line with telemetry on

- Where:
  - `README.md:796-799` ("Once: the Android project") and `:900` ("Update
    it later") run `npx expo prebuild ...` directly;
  - against the project's own rule, `README.md:196-199`,
    `docs/01-structure.md:184-187` and `apps/mobile/scripts/expo.mjs:17`:
    Expo commands run with `EXPO_NO_TELEMETRY=1`.
- What is wrong: called directly, Expo's command line sends anonymous usage
  data to Expo, unless `EXPO_NO_TELEMETRY=1` is set. That is Expo's
  documented switch, and the reason the wrapper sets it. So this step is a
  command that uploads something, which the APK steps must not have.
- Suggested fix: in both places, first run
  `$env:EXPO_NO_TELEMETRY = '1'` in the same PowerShell window. Or add an
  npm script that runs prebuild through a wrapper with telemetry off but
  without `EXPO_OFFLINE`, because prebuild must download Expo's template.

#### RN1 (nit): the APK may allow Android backups of the money database

- Where: `apps/mobile/app.json:10-17`. It has no `android.allowBackup`.
- What it means: Expo documents that, when the setting is missing, the app
  uses Android's default, which allows backups. The phone's SQLite file
  with all the money data could then go into the phone's cloud backup.
- I could not confirm this with a prebuild, which is not allowed here.
- Suggestion: `"allowBackup": false` under `android`, unless the user wants
  phone backups. Syncing with the PC already keeps a copy.

### Polish: checked and OK

- **Plain-http plugin** (`apps/mobile/plugins/with-plain-http.js`):
  - It sets only `android:usesCleartextTraffic="true"` on `<application>`.
    No other permission, no network security config, no other setting.
  - It uses only `expo/config-plugins`.
  - It allows plain http for the whole app, not one address. The README
    says it the same way ("Nami allows it"), and the app only contacts the
    API address the user types.
  - The file comment ("talk to the Nami API") is a little narrower than
    what it does, but harmless.
  - Not checked by a build (no prebuild here).
- **APK README, apart from RS2:**
  - The key goes in `%USERPROFILE%\.android-keys`, outside Nami.
  - `keytool` asks for the passwords. They are never on the command line.
  - The passwords go in the user's own `%USERPROFILE%\.gradle\gradle.properties`.
  - `build.gradle` reads them by property name.
  - The generated `android/` folder and `*.keystore` and `*.jks` are in
    `.gitignore`.
  - The tools and Gradle only download. No step uploads or publishes
    anything.
  - `app.json` sets version `0.4.0`, `versionCode` 1, and the icon and
    adaptive icon with background `#e3f3f1`. The README update steps raise
    `versionCode`.
- **Remembered folds:**
  - `packages/shared/src/folds.ts` never throws. It drops bad or oversized
    values and odd ids, keeps at most 40, and checks only the object's own
    keys.
  - The web reads and writes inside `try`. When storage is blocked, the
    choice lasts for the page.
  - The phone's `loadStored` swallows read errors, and `saveFolds` saves
    one after another and never rejects.
  - Folds are per device, not per user, as asked.
- **Sign-in theme rule:**
  - `shownThemeChoice(choice, signedIn)` gives "system" when signed out.
  - On the web, `useTheme(session !== null)`. The early script in
    `index.html` applies the saved theme only when a token and a readable
    user exist, as `SessionStore.load` does.
  - On the phone, `showsSignedIn` covers the loading screen of a stored
    sign-in.
  - Neither sign-in screen has a theme picker any more.
- **Icon script** (`apps/mobile/scripts/make-icons.mjs` and
  `logo-image.mjs`):
  - It uses only `node:fs`, `node:path`, `node:url` and `node:zlib`. No
    package, no network.
  - It writes only the eight fixed paths inside Nami.
  - With no argument, it never writes `nami-original.png` (the copy only
    happens for a different given path).
  - It processes the picture before replacing anything. I did not run it.
- **The pictures** (viewed; read from their headers):
  - Every output is RGBA (see-through possible).
  - `nami.png` (802 x 615) keeps the white inside the outlines and drops
    the faint marks at the bottom right of the original.
  - `icon.png` sits on the solid pale teal.
  - The adaptive icon's logo stays inside the safe circle.
  - The favicons read at 64 px.
  - `nami-original.png` is older than the outputs and was not rewritten by
    the last run.
  - The README already notes that this artwork may be used only in this
    personal app.
- **Not checked visually:** the card and chart spacing, and the drawn fold
  styles. That needs a running page, which this review does not start.

### How I re-checked

- I read the fix-round and polish code:
  - shared: account, folds, design;
  - API: accounts, limit, users, passwords, app, config, server, 0005 and
    its journal, `review-stage4.test.ts` names;
  - web: Auth, App, theme, fold, logo, `index.html`;
  - phone: SignIn, AppContext, settings, theme-choice, kit, logo, App,
    `app.json`, `package.json`, plugin, scripts;
  - the README sections on limits, Wi-Fi, APK and logo, and `.gitignore`.
- I viewed four PNGs and read the headers of all nine pictures.
- I ran `npm run typecheck` (exit 0) and `npm test` (39 files, 493 tests).
- Not done, as the brief said:
  - no `.env*` file;
  - no server, build, prebuild, Gradle or bundle check;
  - no install, no git;
  - `make-icons.mjs` not run;
  - `apps/api/.data` and `dev-outbox` not opened;
  - no network, no email.
- I changed no code. The `code-review` skill was not run, for the same
  reason as before: it needs git.

## Re-check 2 (2026-12-23, about 12:55)

**Verdict: RS1, RS2 and RN1 are fixed.** No must-fix and no should-fix.
Two minor findings (RN2, RN3) and one nit (RN4), below.

### 1. The "this PC" check (`limit.ts:65-73`)

- **A website in the PC's browser cannot pass it.**
  - The browser always sends Origin on a cross-site POST, also on the
    "simple" `text/plain` POST that needs no preflight, and a page cannot
    change Origin or Host.
  - Origin `null` (sandboxed pages, `file://`, forms with no referrer) is
    refused.
  - DNS rebinding fails the Host check.
  - Tests: `recheck-stage4.test.ts:213-225` and `:234-255`.
- **Some callers do pass**, as the README (lines 452-454) and
  `limit.ts:60-63` say:
  - another Windows account;
  - any program on the PC;
  - any app on a phone on the cable (`adb reverse`).

  Host and the proxy headers are set by the caller, so they only stop
  browsers and well-behaved proxies, not a local program. That matches
  what the code says it does.
- **A device elsewhere cannot pass it.** The socket address is not a
  header. The exception is a forwarder on the PC that adds no proxy
  header, for example `netsh portproxy`, an SSH or dev tunnel, or nginx's
  default `proxy_pass` (Host set to the target, no X-Forwarded-For).
  `docs/04-local-and-deploy.md:338` covers proxies. No Nami step sets one
  up, and Vite has no proxy (`apps/web/vite.config.ts:8`).
- **What passing allows, at most:**
  - The larger per-email window (20 an hour, 40 a day) on register,
    verify, resend, forgot and reset (`routes/auth.ts:26-33`).
  - Nothing else: not sign-in, not the per-address limit, not `/api`, not
    the dev sign-in (`app.ts:105, 119`).
  - All devices together, that is at most 40 wrong codes per email and
    purpose a day: about a 4 in 100,000 chance a day of hitting a live
    code. This is the accepted trade-off.

### 2. The new order in `/auth/verify` (`accounts.ts:453-485`)

- **No faster guessing.** Every guess takes a try under the row lock
  before the hash check (`accounts.ts:265-284`). The try comes back only
  when the hash matches (`:301-307`).
- **Nobody can lock the confirmation without the code.** With the old
  order, anyone could lock it with 5 wrong passwords; now that takes the
  right code (test `recheck-stage4.test.ts:139-152`).
- **A right code with a wrong password answers 401.** That answer shows
  the code was right, but it only helps someone who already has the code.
  They then meet the password lock (5 wrong, then 15 minutes) inside the
  code's 15 minutes.
- **What a stranger can still do:** use up the live code's 5 tries and
  the other-device window. That is S1 by design, and the PC keeps its
  share.
- **Requests at the same moment are fine.** A give-back that races a wrong
  try leaves the right count. If a newer code replaced this one in
  between, the give-back is skipped: one try too many, which is the safe
  side.
- **Timing, no finding.** A waiting sign-up with no live code answers
  `code_expired` without hashing, while an unknown email answers after
  one hash. The reset route has the same pattern. It shows only that a
  sign-up is waiting, which a wrong code shows anyway while a code is
  live.

### 3. S1 on every device that is not the PC

- **The other-device limits are unchanged:** 10 an hour and 20 a day
  (`accounts.ts:157`), and `NO_PC_RULE` is the default.
- **The window check and the try happen together** under the lock
  (`:274-282`), and `saveCode` refuses at the limit (`:217-219`).
- **The count never starts over:**
  - register keeps the row id (`:410-421`);
  - a new id is `devUserId(email)` (`:427`);
  - `saveCode` deletes only codes that expired more than a day ago
    (`:229`);
  - nothing deletes `app_users` rows.

  Test: `recheck-stage4.test.ts:102-111`.
- **A full window also stops replacement.** A refused register throws
  inside its transaction (`:431-432`), so its new details roll back. Once
  the other-device window is full, another device cannot even replace the
  owner's waiting sign-up.

### 4. The README steps

- **RS2: OK.**
  - The prebuild and build blocks start with
    `$env:EXPO_NO_TELEMETRY = '1'` (README 831, 903), and the PowerShell
    syntax is right.
  - Prebuild keeps network access, as the note says (837-838).
  - "Update it later", step 2, repeats the line.
  - `polish-phone.test.ts:109-118` checks every block that runs
    `npx expo` or `gradlew`.
  - `docs/04-local-and-deploy.md:263, 289-293` agree with the README.
- **RN1: OK.**
  - `app.json:13` sets `allowBackup` to false.
  - README 932-936 is right: no cloud backup, the data syncs back, and
    changes not yet synced are lost.
  - The plugin keeps the attribute (`polish-phone.test.ts:126-133`).
- **Safety:** no step deletes anything, and the key and its passwords
  stay outside the Nami folder.

### Findings

**RN2 (minor): web pages in the PC's browser still reach `/auth` as
another device, and share the loopback request limit.**

- **Where:**
  - `app.ts:79-87, 105`
  - `limit.ts:93`
  - `errors.ts:25-31`
  - `README.md:461-463, 469, 470-473`
- **What:**
  - A page on any site can send a simple POST (`text/plain`, JSON body) to
    `http://127.0.0.1:8787/auth/...` without a preflight. CORS only hides
    the answer, and `readJson` reads the body whatever the content type.
    The test at `recheck-stage4.test.ts:247-249` shows such a request
    reaching register.
  - Such a page is rightly not "the PC", but it can do what another
    device can:
    - Use up the limit of 60 requests in 10 minutes. Every loopback caller
      shares it, because the key is the socket address. The owner's web
      app and cabled phone then get "Too many sign-in requests from this
      device", again every 10 minutes while the page stays open. This
      needs no email.
    - With the email, also: fill the other-device code window, replace a
      waiting sign-up (the README's "Still open" item), or lock password
      sign-in with 5 wrong passwords.
  - So two README sentences do not hold for web pages: "On the cable route
    nobody else can" (469) and "only someone on the PC or the cabled phone"
    (462-463).
  - Also, "on the PC the code limit never blocks sign-up or reset" (461) is
    too strong. The PC has its own limit, which someone on the PC can fill
    (`recheck-stage4.test.ts:154-168`).
- **How serious: minor.**
  - It needs a hostile page made for Nami's port, open on the PC while the
    API runs.
  - Recent Chrome and Edge versions may ask the user before a public site
    reaches 127.0.0.1 (to verify; not every browser does).
  - No data can be read.
- **Fix (small):**
  1. In `app.ts`, before the rate limiter, answer 403 to any request whose
     Origin is present and not in `corsOrigins`. The phone app and
     command-line tools send no Origin. Such pages then neither reach
     `/auth` nor use up the shared limit.
  2. Correct the three README sentences.

  At the least, do step 2.

**RN3 (minor, from before this round): the final confirm in `verifyEmail`
does not check that the sign-up is still the one it checked.**

- **Where:** `accounts.ts:465-483`, together with register at
  `accounts.ts:403-434`.
- **What:**
  - `useCode` marks the code used. Then a separate update sets
    `email_verified_at` for the id.
  - A register for the same email can land between those two statements
    (another device, window not full). The used code no longer counts as
    "a code less than a minute ago", so the register goes through and
    replaces the password with its own. The owner's request then confirms
    the account with that password.
  - The old order had the same gap.
- **How serious: minor.** The gap lasts a few milliseconds, and the other
  person cannot see when it opens.
- **Fix:** add `isNull(app_users.email_verified_at)` and a match on the
  `password_hash` that was checked to the update's `where`. If no row
  comes back, answer `code_expired`. Doing the code use and the confirm
  in one transaction under the row lock works too.

**RN4 (nit): README "Build:" (`README.md:900-905`) does not say where to
run it.**

- **What:** `cd apps\mobile\android` is relative to the Nami folder. But
  the prebuild block leaves the window in `apps\mobile`, and the keytool
  step opens a new window.
- **How serious: nit.** It is harmless: the `cd` fails and nothing runs.
- **Fix:** add "In PowerShell, in the Nami folder:", as the prebuild block
  has.

### How I re-checked (re-check 2)

- **I read:**
  - `limit.ts`, `routes/auth.ts`;
  - the code part of `accounts.ts` (lines 109-340) and register, verify,
    resend, forgot and reset;
  - the middleware and routes in `app.ts`, and `server.ts`;
  - `users.ts` (lookup by email), `errors.ts` (`readJson`) and
    `vite.config.ts`;
  - `recheck-stage4.test.ts`, and the `isThisPc` option in
    `helpers.ts`;
  - `app.json`, the plain-http plugin and `polish-phone.test.ts`;
  - the README limits section, the Expo note and the APK steps;
  - `docs/02-schema.md` (auth codes) and `docs/04-local-and-deploy.md`
    (APK and proxy notes).
- **I ran:** `npm run typecheck` (exit 0) and `npm test` (40 files, 507
  tests, at 12:52).
- **I did not touch:** any `.env*` file, servers, builds, installs, git,
  network, email, `apps/api/.data` or `dev-outbox`. I changed no code,
  and `code-review` was not run (it needs git).

## Re-check 3 (2026-12-23, about 13:20)

**Verdict: OK.** RN2, RN3 and RN4 are fixed. No new findings.

### 1. The fixes

- **RN2, the Origin gate (`app.ts:87-93`):**
  - It runs before CORS, the body limit and the `/auth` limit. A request
    whose Origin is present and not in `corsOrigins` gets 403
    `forbidden_origin`. That includes `null` and an empty Origin.
  - Every browser POST carries an Origin, so no web page can reach a
    handler or the shared count any more. That covers `fetch`, forms,
    `sendBeacon` and link pings.
- **RN2, the JSON rule (`errors.ts:30-38`):** `readJson` takes only
  `application/json` (a charset is allowed). It is a second layer: a body
  type a page could send without a preflight is never read.
- **RN3 (`accounts.ts:471, 483-499`):** `confirmSignUp` updates only the
  same id, still unconfirmed, with the password hash that was checked.
  Each hash has its own salt, so a sign-up that replaced it in between can
  never match, and the answer is `code_expired`.
- **RN4:** README 918 now reads "Build (in PowerShell, in the Nami
  folder)". The three README sentences from RN2 are corrected (455-465,
  471-472). "Requests, per device" (473-477) now says who shares the
  count, and "Web pages" (478-490) explains the gate.

### 2. Nothing legitimate breaks

- **Every POST both clients make has a body and sends the JSON type.**
  - Web: `client.ts:71-73`; the POSTs are at lines 134-178 and 264.
  - Phone: `sync/api.ts:79-81`; the POSTs are at lines 132-181.
  - This covers register, verify, resend, login, forgot, reset, profile,
    pin, pin/remove, dev-login and `/sync/push`.
  - No POST is sent without a body.
- **GET requests and requests with no body are not affected.**
  `readJson` is only called from POST handlers. `/health`, `/sync/pull`
  and every `/api` read are GETs that read no body, so the JSON rule never
  touches them.
- **Origins:**
  - The web app's GETs carry Authorization and Origin
    `http://localhost:5173`, and the default list includes it.
  - Vite serves at `localhost:5173` with `strictPort`
    (`vite.config.ts:8`). The default `CORS_ORIGINS` is
    `http://localhost:5173,http://127.0.0.1:5173` (`config.ts:70`), so
    both addresses pass, and preflights are answered by CORS as before.
  - The phone app (React Native fetch), Invoke-RestMethod (README 87-117)
    and the tests send no Origin.
  - The README's POST examples already set `-ContentType
    'application/json'`.
- **Nothing that worked before is lost.** A web app opened anywhere else
  (another port, `file://`) was already blocked by CORS. Now it gets a 403
  it cannot read, and README 486-488 says so.

### 3. Counting POSTs only (`app.ts:124-127`)

- Every `/auth` endpoint is a POST, and routing matches the method
  exactly. There is no method override.
- Any other method on `/auth/*` ends in a cheap 404 (OPTIONS in CORS):
  no hashing, no email, no database write.
- So the requests left uncounted cost no more than `/health`, which was
  never limited. Nothing reopens.

### How I re-checked (re-check 3)

- **I read:**
  - the gate, CORS, the limit and the routes in `app.ts`;
  - `errors.ts`, and every `readJson` caller;
  - `verifyEmail` and `confirmSignUp`;
  - every POST and the headers in the web `client.ts` and the phone
    `sync/api.ts`;
  - the `CORS_ORIGINS` default in `config.ts`, and `vite.config.ts`;
  - the test names in `recheck2-stage4.test.ts`, and the changed tests in
    `recheck-stage4.test.ts` and `polish-phone.test.ts`;
  - the README limits section, its PowerShell examples and the Build
    block, and the matching lines in `docs/03-sync.md` and
    `docs/04-local-and-deploy.md`.
- **I ran:** `npm run typecheck` (exit 0) and `npm test` (41 files, 515
  tests, at 13:18).
- **I did not touch:** any `.env*` file, servers, builds, installs, git,
  network, email, `apps/api/.data` or `dev-outbox`. I changed no code,
  and `code-review` was not run (it needs git).
