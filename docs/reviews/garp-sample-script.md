# Garp's review: the sample transactions script (2026-12-26, about 11:08)

Read-only review of the script the user approved at 10:54. It adds 30
sample transactions for testing "View all".

Files:

- `scripts/sample-transactions.mjs`, `scripts/sample-lib.mjs`,
  `scripts/sample-lib.d.mts`;
- the README section "Sample transactions (for testing)";
- the test `apps/api/test/sample-script.test.ts`.

I did **not** run the script against the user's API. I ran only its test,
against the in-memory test API.

**Verdict: OK to use.** No must-fix. There is one should-fix (S1, the
password shows in one kind of terminal) and three minor points.

## Findings

### S1 (should fix, small): in Git Bash (mintty), the password is shown while typing

- **Where:** `scripts/sample-transactions.mjs:31`,
  `if (!stdin.isTTY) return ask(question);`.
- **What:**
  - In PowerShell and cmd (Windows console or Windows Terminal), stdin is
    a terminal, so raw mode hides every key. That part is right.
  - But Git Bash's default window (mintty) does not give Node a terminal,
    even when someone is typing in it. So the script falls back to
    `readline`, which **echoes the password** on screen and leaves it in
    the scroll-back.
  - The comment "piped in: nothing to hide on screen" assumes no person is
    typing, which is not true there.
  - The README says "PowerShell", but this office's own shell is Git Bash,
    so it is an easy mistake.
- **Fix, one of:**
  - when stdin is not a terminal but stdout is (a person is watching),
    stop with "Run this in PowerShell or cmd, so your password stays
    hidden";
  - or warn and ask for confirmation first.

  A really piped run (no terminal at all) can keep the current path.

### M1 (minor): the README does not say what the samples change while they are there

- **Where:** README "Sample transactions (for testing)".
- **What:** until `--remove`, the samples are real entries.
  - The first wallet's balance goes up by ₱1,905.00 net: ₱5,800.00 in,
    ₱3,840.00 out, ₱55.00 in costs.
  - They count in the totals, the charts and **spending limits**: about
    ₱3,895 of spending over 10 days, which can push a limit to amber or
    red.
- **Fix:** add one sentence saying so.

### M2 (minor): `--remove` also deletes the user's own notes that start with "[sample]"

- **Where:** `sample-lib.mjs:125-127` (`isSample`).
- **What:** the rule is exactly "the note starts with `[sample]`" (case
  sensitive). These are safe and stay:
  - an empty note or no note;
  - "[Sample] …";
  - " [sample] …" with a space first;
  - "my [sample] note".

  The unit test and the end-to-end test cover them. But a user's own note
  that starts with "[sample]" would go too.
- **Fix:** a short README line: "Don't start your own notes with
  `[sample]`."

### M3 (minor, tests): the script's protocol constants are not pinned to the shared ones

- **Where:** `sample-lib.mjs:16-18` (`PUSH_BATCH = 100`,
  `SCHEMA_VERSION = 3`).
- **What:** the script copies these because it is plain `.mjs`.
  - If the shared `SCHEMA_VERSION` or floor changes, the end-to-end test
    would catch it, because the push would get 426.
  - A smaller shared `MAX_BATCH` would not be caught, because the test
    pushes only 30.
- **Fix:** one test line each, comparing them with
  `@nami/shared` `SCHEMA_VERSION` and `MAX_BATCH`.

## Checked and OK

### 1. Safety

- **`--remove` deletes only "[sample]" rows of the signed-in user.**
  - It reads the user's own list (`/api/transactions`, scoped by the
    token), filters with `isSample`, and soft-deletes by id through the
    normal push.
  - The server checks that each row belongs to the user.
- **A changed sample is never deleted blindly.** Each delete's `expect`
  holds the row as the server sent it. So a sample the user edited
  meanwhile becomes a `delete_edited` conflict, not a loss. The script
  then says to run `--remove` again.
- **The token and password are never printed or saved.**
  - Errors show only the API's own message, or "Can't reach NAMI at
    <address>".
  - The sign-in result's token is kept only in memory.
- **The hidden input in PowerShell and cmd:**
  - raw mode is on, nothing is echoed, and Enter ends it;
  - Backspace removes a character;
  - Ctrl+C turns raw mode off and exits with code 130;
  - raw mode is turned off again before continuing.
  - Arrow keys would add their codes to the password, which only causes a
    wrong-password message. That is harmless.

### 2. Correct use of the API (the server's rules, not only the test's)

- **Sign-in:** `POST /auth/login` with
  `{ identifier, password | pin }` and `Content-Type: application/json`.
  A 6-digit answer is sent as a PIN, which is safe because passwords
  always contain a letter.
- **No Origin header.** I checked Node 24's own fetch: its
  `appendRequestOriginHeader` returns early for a script (origin
  "client"), so no Origin is sent and the API's Origin gate lets it
  through.
- **Reading:** `/api/wallets`, `/api/categories`, and
  `/api/transactions` with the same `after` cursor as the web.
- **The push:**
  - `schema_version: 3`, `platform: 'web'`;
  - a device id fixed per user (a SHA-256 of the user id in UUID v4
    shape), so the server sees one device;
  - batches of at most 100;
  - creates carry every field, with `expect: null`;
  - deletes carry all 9 meaning fields in `expect`, `cost_minor`
    included.
- **The test checks it against the server's real contracts:**
  `PushMutationSchema`, `cleanMutation`, `validateRow` and
  `PushRequestSchema`. The end-to-end test then pushes through the real
  app on an in-memory PGlite.

### 3. The data makes sense

- 30 rows, 3 a day, over the last 10 **local** days, today included (the
  same local date as the apps).
- 27 expenses over up to 4 of the user's non-archived expense categories,
  in turn, and 3 incomes (category: the first income category, or none).
- 4 have a cost: 3 expenses (₱10, ₱25, ₱5) and 1 income (₱15).
- All go to the first non-archived wallet.
- **The wallet never goes lower.** Each day's income comes before its
  expenses. Traced from ₱0, the samples' running sum never drops below 0
  (lowest ₱0, ending at +₱1,905). So adding them can never make the
  wallet lower at any moment than it would be without them.

### 4. Errors

- **Wrong password or a lock:** the API's message ("The email, username
  or password is wrong." / "…locked for N more minutes…").
- **No wallet, or no expense category:** a clear message that says what
  to add first.
- **The API is down:** "Can't reach NAMI at http://127.0.0.1:8787. Start
  the API (npm run api), or set NAMI_API_URL."
- **A partial failure:**
  - Each mutation is applied in its own savepoint. The rows that went
    through stay, the refused ones are counted, and the first reason is
    shown.
  - If a push's answer is lost after the server applied it, running "add"
    again would add another 30. That is harmless, because `--remove`
    deletes all samples.
  - A failed `--remove` can simply be run again.

### 5. The end-to-end test

- The test (`sample-script.test.ts:147-174`) creates two of the user's own
  transactions, "rent" and "my [sample] note". It adds 30 samples
  (32 in all), removes them (30 removed), and checks that exactly
  "rent" and "my [sample] note" remain.
- A second `--remove` finds nothing.
- It also checks the "no wallet yet" message.
- `isSample`'s unit test covers null, empty, "[Sample]", a leading space,
  a marker in the middle, and an already-deleted row.

## Checks

- `npm run typecheck`: exit 0.
- `npx vitest run apps/api/test/sample-script.test.ts`, against the
  in-memory test API: 1 file, 11 tests passed, at 11:06.
- **Node's fetch source** was read in memory
  (`process.binding('natives')`), with no network and no files written.
- **Not run against the user's API.**
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, install, git or network.
- **No code changed.**

## Re-check (about 11:28)

**Verdict: OK to use.** M1, M2 and M3 are fixed, and so is the
hidden-key handling. But I have to correct my own S1, and its fix does not
catch the case it was meant for. That is minor now (S1b).

### Correction to my S1

I claimed the password would show "in Git Bash's window". That overstated
it.

- **With its default setup, Git for Windows starts `node` through
  `winpty`** inside mintty (its `/etc/profile.d/aliases.sh` aliases `node`
  to `winpty node.exe`). That gives Node a real console, so stdin is a
  terminal and the password is hidden as in PowerShell.
- **The password only shows without that alias:** `node.exe` typed in
  full, a shell that doesn't load the aliases, or the alias removed.
- **In that case, Node sees both input and output as pipes**, not only
  the input.

### S1b (minor): the new refusal does not catch mintty without winpty, and the README now says it stops

- **Where:**
  - `scripts/sample-lib.mjs:165-168`: `passwordInput` refuses only when
    stdin is not a terminal but stdout is;
  - README "Sample transactions (for testing)": "In Git Bash's window it
    stops, because the password would show while you type."
- **What:**
  - In mintty without winpty, both are pipes, so `passwordInput` returns
    `'line'`. The typed password is shown by the window, not refused.
  - With the default alias, the script runs hidden and doesn't stop.
  - So the README sentence is not true in either case.
  - The refusal it does make, "input piped but a screen", is still
    reasonable.
- **Fix:**
  - Also refuse when both are pipes and the environment says Git Bash
    (`MSYSTEM` set, or `TERM_PROGRAM=mintty`). A fully piped run elsewhere
    stays `'line'`.
  - Reword the README: "Run it in PowerShell or cmd (in Git Bash, as
    plain `node`, which Git Bash starts through winpty)".
- **A read-only check the user can run in Git Bash** to see which case
  they are in: `node -p "[process.stdin.isTTY, process.stdout.isTTY]"`.
  With the alias it prints `[ true, true ]`. As `node.exe` it prints
  `[ undefined, undefined ]`.

### The rest is fixed

- **Order:** the refusal is checked first in `main()`, before any
  question or any API call.
- **`hiddenKeys`:**
  - Enter or Ctrl+D finish, and Ctrl+C cancels (exit code 130, raw mode
    turned off first).
  - Backspace removes a whole character.
  - A chunk that starts with Esc (arrow keys, F-keys, Esc) is ignored, and
    so are other control characters such as Tab.
  - The password is never trimmed, in either mode.
  - Nit: an arrow key arriving in the same chunk after other keys (very
    fast typing) would add its "[D" letters. That is harmless: it only
    causes a wrong-password message.
- **Piped runs:** one line reader serves both prompts, so the second
  prompt is not lost.
- **M1 and M2 (README):** it now says the samples are real entries until
  removed (+₱1,905 to that wallet, counted in totals, charts and spending
  limits), and "Don't start your own notes with `[sample]`".
- **M3:** the test now compares the script's `SCHEMA_VERSION` and
  `PUSH_BATCH` with the shared `SCHEMA_VERSION` and `MAX_BATCH`
  (`sample-script.test.ts:105-106`), and tests `passwordInput` and
  `hiddenKeys`.

### Checks (re-check)

- `npm run typecheck`: exit 0.
- The sample-script tests ran with the history tests (16 files, 256
  tests, at 11:26), against the in-memory test API only.
- **Not run against the user's API.**
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, install, git or network.
- **No code changed.**

## Last minors (about 11:34; written down at 14:10)

**S1b is fixed.** `passwordInput(stdinIsTTY, stdoutIsTTY, env)` now
gives:

| Case | Result |
|---|---|
| A real terminal (PowerShell, cmd, Git Bash through winpty, VS Code) | `'raw'` (hidden) |
| Input piped but a screen | `'refuse'` |
| Both pipes inside Git Bash or mintty (`MSYSTEM` set, or `TERM_PROGRAM=mintty`) | `'refuse'` |
| Both pipes elsewhere | `'line'` |

- **Tests** (`sample-script.test.ts:110-120`): they cover every case:
  - `MINGW64`, refuse;
  - mintty, refuse;
  - VS Code, `'line'`;
  - Git Bash with a terminal, `'raw'`.
- **The script** passes `process.env`.
- **The README is accurate.** It says Git Bash usually works and the
  script stops by itself if the password could show. It also gives the
  read-only `node -p` check.

### Checks (last minors)

- `npm run typecheck`: exit 0.
- The sample-script and web history tests passed (2 files, 39 tests, at
  11:33), against the in-memory test API only.
- **Not run against the user's API.**
- **Not opened or listed:** no `.env*` file, `.data` or `dev-outbox`.
- **No code changed.**
