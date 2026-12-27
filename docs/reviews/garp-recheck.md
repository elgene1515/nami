# Re-check of Judai's fixes (stage 1 and stage 2)

Reviewer: Garp. Date: 2026-12-22. Read-only. Nothing was edited except this file. No `.env*` file was opened,
read or searched.

Inputs:
- Judai's replies: `docs/reviews/judai-fixes-stage1.md` and `docs/reviews/judai-fixes-stage2-web.md`.
- The changed files named in the brief, read in the code itself.
- The same-day requests: category delete, the CSS redesign and the theme picker.
- `apps/mobile` was not looked at.

## Verdict: OK

- Every must-fix and should-fix from both reviews is fixed, and each fix has a test that fails on the old code.
  The two exceptions are web S1 and N1, which need a DOM test setup; both are right by reading.
- The deferrals are reasonable.
- One new should-fix (R1, in the savepoint error handling). It does not block today, but it should land before
  the phone sync in stage 3. Six new nits (R2 to R7).

Checks run once, as allowed:
- `npm run typecheck`: clean (shared, api, web).
- `npm test`: 21 files, 296 tests, all passed (in-memory PGlite only). This matches Wilms's run.

---

## Stage 1 findings (`garp-stage1.md`)

| # | Result | Checked where | Test fails without the fix? |
|---|---|---|---|
| M1 | Fixed | See below | Yes: before the fix, the API case was a 500 |
| S1 | Fixed (see R1) | See below | Yes: the whole push was a 500 before |
| S2 | Fixed | See below | Yes: the delete was applied before |
| S3 | Fixed | See below | Yes |
| S4 | Fixed | See below | Yes |
| N1 | Deferred: reasonable | Needs parallel connections, which PGlite does not have | n/a |
| N2 | Deferred: reasonable for now | See below | n/a |
| N3 | Fixed | `apps/api/src/db/rows.ts:58-65`: own row `FOR UPDATE` with `user_id`; another user's row is read unlocked; used at `push.ts:119` and `:268` | Behaviour test only (locks cannot be seen on PGlite) |
| N4 | Fixed | `config.ts:55`: development or test, any letter case | Yes |
| N5 | Fixed | `drizzle/0002_trigger_search_path.sql` plus a journal entry. It runs on the user's own data folder at their next `npm run api`, which is expected | Yes (`:179`) |
| N6 | Fixed | `packages/shared/src/money.ts:45-47`: commas only as thousands groups; "0,500" refused | Yes |
| N7 | Fixed | `devices.ts:48-51`: `409 server_too_old` for push and pull; error code added | Yes |
| N8 | Deferred: reasonable | Pesos only in v1 | n/a |
| N9 | Fixed (test added) | `review-fixes.test.ts:192` | Yes, if `user_id = …` is dropped |
| N10 | Deferred: reasonable | The fallback is tested | n/a |

**M1 (timestamps and text).**
- `packages/shared/src/dates.ts:34-40`: a round trip of the first 19 characters, and year 1 or later.
- `packages/shared/src/text.ts:10-24` (`isSafeText`) is used by `zName` and `zOptText`
  (`entities.ts:43-44`), which covers every text column, and by dev sign-in (`app.ts:37-38`).
- Tests: shared "M1" and `apps/api/test/review-fixes.test.ts:22-50`.

**S1 (one bad change no longer fails the whole push).**
- `push.ts:81-90` puts each mutation in a savepoint. `sqlstate.ts:32-35` tells data errors apart.
- The rejected answer is logged in the outer transaction. A replay gets the same answer and message.
- Restored parents and the counter roll back together with the change.
- Test: `review-fixes.test.ts:52-84` (a test-only CHECK).

**S2 (rule 9: no parent delete while live children exist).**
- API: `push.ts:158-164` and `:239-252`, with `CHILDREN` (`fields.ts:61-70`). Only live children of the same
  user are counted, and the check runs under the user's row lock. The has_children answer is logged.
- Web: `conflicts.ts:74-79, 96-98`; the loan delete undoes its entry deletes on has_children.
- Tests: `review-fixes.test.ts:86-139` (all four parents, plus "only deleted children").

**S3 (totals past the safe range).**
- `apps/api/src/routes/read.ts`:
  - `:44-49`: `total` refuses anything that is not an exact safe integer, including a difference that leaves
    the range (`:92`).
  - `:30`: SQLSTATE 22003 also gives `422 total_too_large`.
- Accepted trade-off: one oversized total blocks the whole wallets list. This is only reachable past
  90 trillion pesos.

**S4 (sign-in code when other devices can reach the API).**
- `config.ts:28-31, 70-80`: fails closed. Anything not recognised as loopback needs `DEV_LOGIN_CODE` (8 or more
  characters), for example `0.0.0.0`, `::`, `127.1` or `::ffff:127.0.0.1`. That is the safe side.
- `app.ts:51-56, 103-105`: the code is compared on SHA-256 digests with `timingSafeEqual`.
- `/health` reports only a yes/no (`:95`). `server.ts:27` passes the code through.
- Web: `App.tsx:125-176` shows the code field after health asks for it or after a 401.

**N2 (deferred).**
- Before the phone outbox, the API needs a one-line check that a reused mutation_id names the same row.
- The web never reuses a mutation_id for another row: the new RetryGuard resends identical mutations only.

---

## Stage 2 findings (`garp-stage2-web.md`)

| # | Result | Checked where | Test fails without the fix? |
|---|---|---|---|
| M1 | Fixed | See below | Yes |
| M2 | Fixed | See below | Yes |
| S1 | Fixed | See below | No test (needs a DOM setup); right by reading |
| S2 | Fixed | See below | Yes for the guard; the hook wiring is right by reading |
| S3 | Fixed | See below | Yes |
| S4 | Fixed | See below | Yes (pure functions); the listener is right by reading |
| N1 | Fixed | `App.tsx:264, 266` (`key={route.id}`); the `ErrorBoundary` is also keyed per route (`:259`) | No test (DOM) |
| N2 | Fixed at both ends | `entities.ts:46-47` (`zColor`), `format.ts:56`, `Wallets.tsx:43` | Yes. See R3 for stored rows |
| N3 | Fixed | `format.ts:46-53` (`safeSum`), `ui.tsx:6-7` ("Too large"), `ui.tsx:134-156` (`ErrorBoundary`) | Yes |
| N4 | Fixed | `save.ts:67, 72` | Yes (`:174-184`) |
| N5 | Fixed | `conflicts.ts:178`: fails and keeps the issue | Yes (`:275-282`) |
| T1-T3, T5 | Done | `review-web.test.ts`; `deleteLoan` is the same function the screen calls | n/a |
| T4 | Partly: reasonable | A DOM test package is a new dev dependency and the user's call | n/a |

**M1 (loan delete).** `lib/loanDelete.ts:23-111`; `screens/Loans.tsx:221-232`; `context.ts:116-132`.
- Before deleting, it re-reads the loan and compares its M fields, and re-reads the entries and compares the
  ID set. If either changed, nothing is sent.
- If anything fails, `undo` asks the server which entries are deleted and restores exactly those.
- If the answer to the loan step is lost, it re-reads the loans before undoing.
- I traced the restore through `decide()`. `expect.deleted_at` is set and so is the server's value, so the
  restore applies. Rule 8 finds the loan live.
- Tests: `review-web.test.ts:82-152` and `:306-333` (real API). See R7 for the gap.

**M2 (unknown answers).** `save.ts:61, 95-101`: fails closed for unknown or missing answers.
`has_children` is now known (`conflicts.ts:34-35`). Tests: `review-web.test.ts:156-172`.

**S1 (frozen base row).** `Loans.tsx:196` and `Stashes.tsx:188` keep the row the sheet was opened with.
Archive and Delete use it too, which is right: `deleteLoan` compares against what the user saw.

**S2 (no duplicate on retry).**
- `lib/retry.ts:13-60` with `context.ts:78-107`.
- After network, timeout or 5xx errors, the same mutations go again. The new IDs and the clock are ignored in
  the signature; a delete or archive time counts only as set or not set.
- A changed form is refused.
- A 4xx clears the guard.
- Test: `:189-220`.

**S3 (timeout).** `client.ts:46-50, 73-94`: AbortController, 25 seconds. The timer also covers reading the
body and is cleared in `finally`. Test: `:223-238`.

**S4 (other tabs and no session).**
- `session.ts:19-30` (`followSession`, `isSessionKey`) and `App.tsx:51-63`.
- `client.ts:70, 178-182, 191`: `noSession` signs out.
- Tests: `:240-259`.

---

## The same-day requests

**Category delete.** `lib/categoryDelete.ts`, `screens/Categories.tsx:101-118, 138-169`. Tests:
`themes-categories.test.ts:87-167`.
- **Before anything moves:** it re-reads the categories, compares name, kind and deleted, and checks that the
  target is live, of the same kind, not archived and not itself.
- **The moves:** page by page (1000), in parts of 100. Each move changes only `category_id` and expects only
  `category_id`.
- **Concurrent edits:**
  - An amount or note edited elsewhere does not block the move.
  - A category changed elsewhere stops it.
  - A transaction added meanwhile is caught by the next page, or the server refuses the delete with
    has_children (rule 9). The moves already done are reported and kept.
  - No money changes: only `category_id` moves.
- **Default categories:** they are only created when the user is first created (`auth/users.ts:28-31`), so a
  deleted default does not come back.
- See R2 for one dead end.

**Theme picker.** `theme.tsx`, `index.html:9-26`.
- Only fixed values are written: `light`/`dark` into `data-theme`, `colorScheme` and two fixed colors. There
  is no XSS path.
- The theme is set before the first paint, so there is no flash in the normal case. See R6 for the
  blocked-storage case.

**CSS redesign.** `styles.css` has no `@import`, `url(…)`, web fonts or `http` links, so the page makes no
outside requests (grep). I did not judge the look; I cannot run the app.

**XSS.** Grep again for `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `eval`,
`new Function` and `document.write` in `apps/web/src`: none.

---

## New problems

### R1 (should-fix, before stage 3): a database-state error becomes a permanent, logged "rejected"

- **Where:** `apps/api/src/db/sqlstate.ts:32-35` treats all of class 23 as "this change's values". With S1 the
  error is logged as `rejected` (`push.ts:84-89`), and every retry of that mutation replays it
  (`push.ts:97-113`).
- **Why it matters:** class 23 also holds 23505 (unique violation) and 23503 (foreign key). Here they come from
  the database's state, not from the values. The only unique indexes on synced tables are
  `(user_id, server_seq)` (`schema.ts:81, 100, 118, 163, 180, 214, 238`), and a create with an existing ID never
  reaches the INSERT (`decide()` answers `unchanged`, or the API answers `forbidden`).
- **Failure case:**
  1. The per-user counter falls behind its rows, for example after a data folder is restored from an older copy
     or edited by hand.
  2. Every change from then on is answered "rejected: The database refused this change: duplicate key…" and
     logged.
  3. After the counter is repaired, the same mutations still replay as rejected.
  - **On the web:** the user sees the message, so nothing is silently lost.
  - **On the phone (stage 3):** a rejected answer takes the change out of the outbox for good. Before S1, this
    was a 500 and the change stayed queued.
- **Fix:** count as "this change's values" only class 22 plus 23502 (not null) and 23514 (check). Let every other
  error fail the whole push, as before. Add a test that a 23505 is not a data error.

### R2 (nit): category delete can dead-end with a misleading message

- **Where:** `lib/categoryDelete.ts:63-67` (with `:46-48`).
- **Failure case:**
  1. A category's kind is changed after use. The form allows this and says so: "Changing this does not move
     past transactions" (`Categories.tsx:135`).
  2. Its old transactions keep the old kind.
  3. Moving them to any target of the category's current kind is refused by the server's category-kind rule
     (`push.ts:311-313`).
  4. "Move and delete" therefore never succeeds with a target. The message blames "another device or refused".
     Same-kind transactions in the same part are moved anyway. Only "No category" works.
- **Fix:** show the first refused answer's `message`. Optionally send transactions whose kind does not match the
  target to "No category", or warn before starting.

### R3 (nit): the stricter color rule has no check for colors already stored

- **Where:** `entities.ts:47`. The whole-row checks are `push.ts:151-154` and `apps/web/src/lib/mutations.ts:45`.
- **Failure case:** a wallet, category or stash stored earlier with a color that is not `#rrggbb` fails every
  later update and delete with "color: must be a color like #0f766e".
  - Wallets can be fixed with "No color".
  - Categories and stashes have no color field in the web, so they stay stuck.
  - None is expected in the user's data: the web's color input always gives `#rrggbb`, and categories are made
    with no color. Older test data used "red".
- **Fix (if wanted):** a one-time migration that sets non-`#rrggbb` colors to null.

### R4 (nit): the loan-delete undo can restore an entry that another device deleted

- **Where:** `lib/loanDelete.ts:90-97`. It restores every entry of this run that is no longer live.
- **Failure case:** another device deletes one entry between the check and the delete or undo (the delete
  answers `unchanged`). That entry is restored as well. This is very rare.
- **Fix:** restore only entries whose delete from this run was `applied`, or whose answer was lost.

### R5 (nit): after an unclear Save, Archive and Delete get the "form was changed" message

- **Where:** `lib/retry.ts:34-37` with `context.ts:82-86`.
- **What happens:** the guard refuses any other mutation in the same sheet. That is safe, but the text ("the
  form was changed since") is wrong for those buttons.
- **Fix:** a neutral text, for example "The last save may or may not have gone through. Close the form and
  reload before doing anything else."

### R6 (nit): no-flash script with storage blocked

- **Where:** `index.html:14-20`.
- **Failure case:** if `localStorage` throws, the `catch` also skips the system dark check. A dark-system
  browser with storage blocked starts light, then switches when React loads.
- **Fix:** do the `matchMedia` check outside the `try` around `getItem`.

### R7 (nit, test): the loan-delete undo is tested only with the fake API

- **Where:** `review-web.test.ts:51-80` (fake) and `:306-333` (real API: stop and success only).
- **Gap:** the restore mutations themselves are never sent to the real server. They are right by reading.
- **Fix:** add one real-API case. Wrap `push` so that browser B edits the loan's principal just before the loan
  delete goes through; `delete_edited` then triggers the undo, and the test checks that every entry is live
  again.
