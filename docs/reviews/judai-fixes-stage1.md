# Nami stage 1: fix round for Garp's review

Reply by Judai to `docs/reviews/garp-stage1.md`, 2026-12-22. One line per
finding: fixed or deferred, where, and the test that fails without the fix.
Test files: `packages/shared/test/review-fixes.test.ts` (shared) and
`apps/api/test/review-fixes.test.ts` (API), plus the ones named below.

Result after the fixes: type-check clean (shared, api, web); `npm test` 19
files, 266 tests pass (shared 126, api 90, web 50); `npm run web:build`
works. No new packages. After the web fixes and the self-review in the same
round: 21 files, 296 tests (see `judai-fixes-stage2-web.md`, which also
lists the self-review follow-ups to this file).

## Must-fix

**M1. Fixed.**
- Timestamps: `packages/shared/src/dates.ts:34` (`isIsoTimestamp`). The parsed
  value must give back the same date and time (round trip), year 1 to 9999.
  Refuses 2026-02-30, 2026-04-31, 2025-02-29, 0000-01-01, hour 24, month 13,
  minute 60, second 60.
- Text: new `packages/shared/src/text.ts:10` (`isSafeText`: no U+0000, no lone
  surrogate), used by `zName` and `zOptText` (`packages/shared/src/entities.ts:43-44`)
  and by dev sign-in's `email` and `display_name` (`apps/api/src/app.ts:37-38`).
- Tests:
  - shared: "M1: timestamps that PostgreSQL accepts" (refuses or accepts each
    value) and "M1: text that PostgreSQL stores unchanged".
  - API: "a rolled-over date between two good changes: applied, rejected,
    applied", "year 0000, a NUL in a note and a broken character in a name
    are rejected", and "dev sign-in refuses a NUL in the email or name"
    (that one was a 500 before).

## Should-fix

**S1. Fixed.** `apps/api/src/sync/push.ts:81` (`processInSavepoint`).
- Each mutation runs in a Drizzle nested transaction (a savepoint).
- A data error, SQLSTATE class 22 or 23 (since the re-check: class 22,
  23502 and 23514 only, see `judai-fixes-recheck.md` R1), is detected by
  `apps/api/src/db/sqlstate.ts:32` (`isDataError`). It rolls back only that
  mutation, which is then answered and logged in `sync_mutations` (outer
  transaction) as `rejected`, `validation`, "The database refused this
  change: ...". A retry gets the same answer, marked `replayed`.
- Every other error still fails the whole push.
- Test: "rejected and logged; the others applied; a retry gets the same
  answers". It adds a test-only CHECK on its own in-memory server, then
  pushes [good, refused, good] twice.

**S2. Fixed (Wilms's decision, the user may overturn it).**
- `apps/api/src/sync/push.ts:158` (check) and `:239` (`liveChildren`), using
  the new `CHILDREN` list (`packages/shared/src/sync/fields.ts:61`, the reverse
  of `REFERENCES`).
- A delete of a wallet, category, stash or loan that still has live children
  of the same user is not applied. The answer is `conflict` with the new
  reason `has_children`, `fields: []` and a message such as "Not deleted: it
  still has 1 loan entry. Delete or move them first, or archive it." (wording
  made neutral in the self-review). It is logged, so a replay
  answers the same.
- Written down as rule 9 in `docs/03-sync.md` section 9 (table row added),
  and in section 12 (the phone queues entry deletes before the loan's
  delete).
- Web: `apps/web/src/lib/conflicts.ts` has the new reason, with the choices
  "Archive it instead" (an update setting `archived_at`) and "Keep it".
  Sync issues shows the server's message.
- Tests:
  - API: "wallets / categories / stashes / loans: not deleted while a child
    added on another device is live; deleted after it" (4 tests) and "a delete
    of a wallet with only deleted children is applied".
  - Shared: "CHILDREN is the reverse of REFERENCES".
  - Web: "has_children: archive it instead (once)" and "deleting a loan that
    got an entry on another device: has_children, then Archive it instead".
- Changed test: the random-ledger test in `apps/api/test/balances.test.ts`
  deleted a stash that had movements. It now deletes the movements first, in
  the same push.

**S3. Fixed.** `apps/api/src/routes/read.ts:44` (`total`) and `:17`
(`tooLarge`).
- Every total is checked: balance, stashed, available (`:92`), saved, the
  amount per wallet, outstanding.
- A value that is not an exact safe integer answers `422 total_too_large`
  with a plain message. A SUM past PostgreSQL's bigint (SQLSTATE 22003) gives
  the same answer (`:30`) instead of a 500.
- Documented in `docs/02-schema.md`, "Money types".
- Tests: "opening balance MAX_MINOR plus an income of 2: /api/wallets answers
  422 total_too_large" and "total() takes only exact whole numbers".

**S4. Fixed.**
- `apps/api/src/config.ts`:
  - `:28` `isLoopbackHost` (127.x.x.x, ::1, localhost).
  - `:76` refuses to load with a non-loopback HOST and no `DEV_LOGIN_CODE`.
  - `DEV_LOGIN_CODE` must be at least 8 characters.
- `apps/api/src/app.ts:103`: dev sign-in compares the `code` in constant time
  (SHA-256, then `timingSafeEqual`).
- `/health` reports `dev_login_code_required` (`:95`).
- `apps/api/src/server.ts:27` passes the code through.
- Web: the sign-in page shows a "Sign-in code" field when health asks for one.
- README settings table, `docs/04-local-and-deploy.md` and
  `apps/api/.env.example` updated. The example only got lines added at the
  end: the session's permission rules block reading `.env` files.
- Tests:
  - API: "S4: a HOST other devices can reach needs DEV_LOGIN_CODE (8
    characters or more)" and "health says so; sign-in needs the right code".
  - Web: "dev login sends the sign-in code when one is given".
- Changed test: "reads the settings" now gives a code with HOST 0.0.0.0.

## Nits

| # | Answer | Where | Test |
|---|---|---|---|
| N1 device registration race | Deferred | `apps/api/src/sync/devices.ts` | Only possible on hosted PostgreSQL with parallel connections; PGlite runs one at a time. Belongs to the Supabase move, with the real-PostgreSQL tests of 03-sync section 15. |
| N2 reused mutation_id names another row | Deferred | `apps/api/src/sync/push.ts` (5.1) | Not in the Manager's list for this round. A one-line check, worth doing before stage 3's phone sync goes live. |
| N3 lock before owner check | Fixed | `apps/api/src/db/rows.ts:58` (`loadRowForWrite`: `FOR UPDATE` only with `AND user_id`, unlocked read otherwise), used at `push.ts:119` and `:268` | "N3: another user's row is still answered forbidden". Lock behaviour itself can't be tested on PGlite (one connection). |
| N4 NODE_ENV exact match | Fixed | `apps/api/src/config.ts:55`: dev auth only with development or test, any letter case | "N4: dev sign-in only with NODE_ENV development or test, in any letter case" |
| N5 trigger search_path | Fixed | New migration `apps/api/drizzle/0002_trigger_search_path.sql` (`SET search_path = public, pg_temp`), with journal entry and snapshot copy. The user's existing database gets it at the next `npm run api` | "N5: the trigger function has a fixed search path" |
| N6 parseMoney commas | Fixed | `packages/shared/src/money.ts:47`: commas only as thousands groups | "N6: a comma only as a thousands separator" (12,50 / 1,2,3 / 1234,567 / ,500 / 1,23 / 1,2345 / 0,500 refused) |
| N7 schema_version upper bound | Fixed | `apps/api/src/sync/devices.ts:48`: `409 server_too_old` for push and pull; error code added in `packages/shared/src/sync/protocol.ts:90`; 03-sync section 13 row | "N7: an app newer than the server gets a clear whole-request error (push and pull)" |
| N8 currency rules dead code | Deferred | `apps/api/src/sync/push.ts` | Pesos only in v1 (D11). Comes with the second currency, together with 02-schema 4.2. |
| N9 cross-user reads by ID | Fixed (test added) | `apps/api/test/review-fixes.test.ts` | "N9: lists addressed by ID never show another user's rows" fails if `user_id = ...` is removed from either route |
| N10 30-day log clean-up | Deferred | none yet | Not built in v1. The fallback it relies on is tested. Planned with the Supabase move (a scheduled job). |
