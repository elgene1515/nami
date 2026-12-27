# Nami stage 1: cross-check by Garp

**Verdict: fix first.** One must-fix (values that pass the shared contract
but make PostgreSQL fail, which jams a device's sync for good). The sync core
itself (cursor, idempotency, conflict table, user isolation, SQL building) is
sound and matches `03-sync.md`.

- Date: 2026-12-22, 14:50. Reviewer: Garp. Author: Judai.
- Scope: `packages/shared/src/**`, `apps/api/src/**`, `apps/api/drizzle/0000_init.sql`,
  `0001_sync_triggers_views.sql`, `apps/api/test/*`, `packages/shared/test/*`.
- Method: read-only review of every file in scope against `02-schema.md` and
  `03-sync.md`. No code changed. The `code-review` skill was not run (optional
  for this practice project, and there is no git diff to point it at).
- Runs (once each, as allowed):
  - `npm test`: **12 files, 172 tests, all pass** (15.7 s, in-memory PGlite).
  - `npm run typecheck`: **`packages/shared` and `apps/api` clean.** The run then
    failed in `apps/web` (`TS18003: No inputs were found`, no `src` yet): the
    root script now includes the web workspace Judai is building in parallel.
    Not a stage 1 problem; not chased.
- One extra check outside the project: a Node one-liner in a scratch folder
  confirmed that JavaScript's date parser accepts `2026-02-30T00:00:00Z`
  (rolls to 2026-03-02), `2026-04-31T00:00:00Z` and `0000-01-01T00:00:00Z`.
  The PostgreSQL side of the failure cases below is from reading (the brief
  allows no new test runs).

---

## Must-fix

### M1. Values the contract accepts but PostgreSQL refuses: the whole push fails, and the retry fails the same way forever

- `packages/shared/src/dates.ts:5` and `:29-31` (`isIsoTimestamp`: regex plus
  `Date.parse`, no calendar check)
- `packages/shared/src/entities.ts:33-35` (`zIsoTime`), `:42-43` (`zName`,
  `zOptText`: any string, including NUL)
- `apps/api/src/sync/push.ts:54-68` (all mutations in one transaction, no
  per-mutation isolation)

**Failure case.** A device pushes a batch of 30 changes. One of them has
`updated_at: "2026-02-30T00:00:00Z"` (or `"0000-01-01T00:00:00Z"`), or a note
containing `"\u0000"` (pasted text). The shared contract accepts it
(`Date.parse` rolls Feb 30 over to Mar 2; zod strings allow NUL). The
`INSERT`/`UPDATE` then raises in PostgreSQL ("date/time field value out of
range", "invalid byte sequence for encoding UTF8: 0x00"). The transaction rolls
back and the API answers `500`. By section 13 the phone keeps everything and
retries, and by the freeze rule (section 3) it resends the **same body**. Every
retry fails; the oldest entry of that row is in every batch, so all 30 changes
(and everything behind them) are stuck until the app data is wiped, which
loses the unsynced data. This breaks section 6's promise "one bad mutation does
not hold back the rest of the batch".

**Fix.**
1. `isIsoTimestamp`: add a round-trip check, as `isCalendarDate` already does,
   for example `new Date(v).toISOString().slice(0, 19) === v.slice(0, 19)` and a
   year of at least 1 (or a sane floor such as 1900). That refuses Feb 30,
   Apr 31 and year 0000.
2. Every text schema (`zName`, `zOptText`, also `display_name` in
   `app.ts:30`): refuse `\u0000`, and lone surrogates too
   (`s.isWellFormed()`, Node 20+). PostgreSQL would otherwise store a lone
   surrogate as U+FFFD, so the device's own value and the server's differ.
3. Tests: shared `validate.test.ts` cases for these values, and an API test
   with one such mutation between two good ones, expecting
   `['applied', 'rejected', 'applied']` and status 200.

---

## Should-fix

### S1. No per-mutation isolation in push: any unexpected database error still takes down the whole batch

- `apps/api/src/sync/push.ts:64`

**Failure case.** Same as M1 for any value or race the contract does not
foresee (a future CHECK, a foreign key race on hosted PostgreSQL). One mutation
fails, 99 good ones are not applied, and the retry repeats the failure.

**Fix (defence in depth, after M1).** Run each `processMutation` in a
savepoint (Drizzle nested `tx.transaction(...)`). On a data error (SQLSTATE
class `22` or `23`) roll back to the savepoint and answer `rejected`
(`reason: 'validation'`, a short message, logged like other rejections). Let
every other error (connection, `40001`, `40P01`) fail the whole request as now,
so the retry stays safe. Savepoints keep the counter lock, so the cursor
guarantee is unchanged.

### S2. Delete of a parent that already has a live child: applied, and that child's money drops out of every total (the mirror of rule 8)

- `packages/shared/src/sync/merge.ts:56-63` (delete is decided on the row's own
  M fields only)
- `apps/api/src/sync/push.ts:141-143` (no reference or child checks for a delete)

**Failure case.** Loan L (lent), no entries. Phone B, online, records a
payment of 1,000.00 into GCash: applied. Phone A, which never saw that payment,
deletes L (its delete expects only L's own fields, which did not change):
applied. Now `wallet_entries` drops the payment (`l.deleted_at IS NULL`), so
GCash shows 1,000.00 less than the money really in it, on every device, with no
conflict shown to anyone. Same for a wallet deleted after another device added
an expense to it (the expense vanishes from all balances), and a stash deleted
after another device allocated to it (the earmark vanishes). Rule 8 promises
"money never disappears because of a race"; it covers only the order
"delete first, child second".

**Fix (needs a design decision, then a note in 03-sync section 9).** For a
delete of `wallets`, `stashes` or `loans`, check for live children of this user
(`transactions.wallet_id / to_wallet_id`, `stash_movements.stash_id / wallet_id`,
`loans.wallet_id`, `loan_entries.loan_id / wallet_id`). If there are any,
answer `conflict` (`delete_edited`, or a new reason such as `has_entries`), so
the deleting device sees "Changed on another device after you deleted it".
The phone's "delete loan with its entries" (section 12) then has to queue the
entry deletes **before** the loan's delete. Add an API test for each parent
table.

### S3. Read totals are not checked for the safe-integer range; a too-large total comes out silently wrong

- `apps/api/src/routes/read.ts:24` (`num`), `:66` (`balance - stashed`),
  `:130-133`, `:163`
- `apps/api/drizzle/0001_sync_triggers_views.sql:81`, `:89`, `:98`

**Failure case.** A wallet with `opening_balance_minor = 9007199254740991`
(allowed) and one income of 2. PostgreSQL sums to 9007199254740993; PGlite
hands that over as a `BigInt`, `Number()` rounds it to 9007199254740992, and
`/api/wallets` shows a wrong balance with no error, while `ledger.ts`
(`walletBalances`) throws `MoneyError` for the same data. Past the bigint range
the `::bigint` cast fails and `/api/wallets` answers 500. `02-schema.md`
("Money types") says the API checks the result is a safe integer before
sending it; that check is missing.

**Fix.** Make `num` refuse anything that is not a safe integer
(`typeof v === 'bigint'` or `!Number.isSafeInteger(Number(v))`), and check
`available_minor` the same way. Return a clear error (or a per-row
`overflow: true` flag) instead of a rounded number. Add one API test with the
case above.

### S4. Dev sign-in is open to the whole network when HOST is not this PC

- `apps/api/src/config.ts:40-48`, `:62`
- `apps/api/src/app.ts:77-84`

**Failure case.** The README and `04-local-and-deploy.md` offer
`HOST=0.0.0.0` for "same Wi-Fi". Anyone on that network (on this PC, a company
network) can `POST /auth/dev-login` with the user's email, or just
`demo@nami.local`, get a 30-day token for that user ID, and read and change all
of the user's finances. The README warns about it, but nothing in the code
stops it.

**Fix.** In `loadConfig`, refuse a non-loopback `HOST` in dev auth mode unless
an explicit setting such as `DEV_LOGIN_ALLOW_NETWORK=true` is present, or
require a `DEV_LOGIN_PASSPHRASE` in the login body whenever the host is not
loopback. Add a config test. (See also N4.)

---

## Nits

- **N1. Device registration race on hosted PostgreSQL.**
  `apps/api/src/sync/devices.ts:8-20`. Two first contacts with the same new
  `device_id` from two users: both see no row, both insert with
  `ON CONFLICT DO NOTHING`, and the second continues without a 403 on a device
  owned by the first. Fix: after the insert, read the owner again (or
  `ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id RETURNING user_id`) and
  compare. Also scope `notePush` / `notePull` (`:22-31`) by `user_id`. No effect
  on PGlite, where everything runs one at a time.
- **N2. A reused `mutation_id` answers about another row.**
  `apps/api/src/sync/push.ts:78-94`. The replay returns the logged
  `entity`/`row_id`'s row, even when the incoming mutation names another row.
  Fix: if `seen.entity !== m.entity || seen.row_id !== m.id`, answer
  `rejected` ("mutation_id already used for another change"), not logged.
- **N3. Row locks before the owner check.** `apps/api/src/db/rows.ts:43-46`,
  used at `push.ts:100` and `:215`. `FOR UPDATE` locks the row even when it
  belongs to another user, so on hosted PostgreSQL one user's push can briefly
  hold another user's row. Fix: lock with `AND user_id = $user`, and find the
  "forbidden" case with a plain (unlocked) read.
- **N4. Production guard is exact-match.** `apps/api/src/config.ts:46`.
  `NODE_ENV=Production` or `prod` passes. Fix: compare case-insensitively, or
  allow dev auth only when `NODE_ENV` is `development` or `test`.
- **N5. Trigger function without a fixed search path.**
  `apps/api/drizzle/0001_sync_triggers_views.sql:9-27`. Supabase's database
  linter flags this ("function search path mutable"). Fix: add
  `SET search_path = public` to `nami_stamp_row` (a new migration, since 0001
  has run).
- **N6. `parseMoney` drops every comma.** `packages/shared/src/money.ts:43`.
  `"12,50"` (decimal comma) becomes 1,250.00 and `"1,2,3"` becomes 123.00, a
  100x error on the first. Fix: accept commas only as thousands groups
  (`^\d{1,3}(,\d{3})*(\.\d*)?$`), otherwise throw `MoneyError`; add the two cases
  to `money.test.ts`.
- **N7. No upper bound on `schema_version`.** `packages/shared/src/sync/protocol.ts:31`,
  `:43`. A newer app on an older server sends fields the server does not know;
  strict validation turns them into `rejected` results (user-facing conflicts)
  instead of a clear "server too old". Fix: answer a whole-request error when
  `schema_version > SCHEMA_VERSION`.
- **N8. Currency rules are dead code in v1.** `apps/api/src/sync/push.ts:251-283`
  can never fail while only PHP exists, so no test covers them, and the
  02-schema 4.2 rule "currency cannot change once the wallet has entries" is not
  implemented. Fine for v1 (D11); both must come with the second currency.
- **N9. Test gap: cross-user reads by ID.** `apps/api/test/balances.test.ts:143`,
  `:180` only use the user's own stash and loan IDs. Removing
  `t.user_id = ...` from `/api/stashes/:id/movements` or `/api/loans/:id/entries`
  would pass every test. Add one test that asks with another user's ID and
  expects an empty list.
- **N10. Not built yet (noting, not blocking).** The 30-day `sync_mutations`
  clean-up (02-schema 5.2) has no job yet; the value-comparison fallback it
  relies on is built and tested.

---

## Checked and OK

- **Cursor guarantee (section 8).** Every synced write goes through
  `nami_stamp_row`, which updates the user's counter row and holds its lock to
  COMMIT; push takes the same lock first (`push.ts:58-59`). So for one user,
  number order is commit order. The pull is one `UNION ALL` statement (one
  snapshot), each part limited and ordered by `server_seq`, outer
  `ORDER BY ... LIMIT` (`pull.ts:27-38`); `server_seq` is unique per user
  across all tables, so paging cannot skip a row. `has_more`, the empty-page
  cursor and the `409 resync_required` check are right. On PGlite, `query()`
  and `transaction()` share one exclusive lock (checked in the installed
  0.6.3), so a pull never sees an open push.
- **Idempotency.** Log lookup by `(user_id, mutation_id)` after the lock, same
  answer with the current row and `replayed: true`; `detail` keeps reason,
  fields, message and restored parents; `deferred` is not logged; the log line
  is written in the same transaction. After a clean-up, creates answer
  `unchanged` and updates are decided by values.
- **Conflict table (section 9).** `decide()` matches every row of the table,
  including set-or-not for `deleted_at`/`archived_at`, D fields winning
  quietly, "one save is one unit", `edit_deleted` (or `unchanged` for D only),
  `delete_edited`, and restore as an update expecting `deleted_at` set. M/D
  lists in `fields.ts` match the doc.
- **Parents and restore (step 5.5, rule 8).** Parents are looked up per user;
  a deleted parent is restored oldest-first and listed in `restored`; a
  rejected mutation writes nothing (5.6 runs before any restore is written); a
  create of an already-deleted row does not restore parents.
- **User isolation.** Every query is scoped by `user_id` (push, pull, read
  routes); another user's row answers `forbidden` and is never shown; parents
  of another user count as missing; composite foreign keys
  `(user_id, x_id) -> parent(user_id, id)` make cross-user links impossible in
  the database; the trigger refuses a `user_id` change; RLS is on for all 12
  tables and the views use `security_invoker`.
- **SQL injection.** Table and column names come only from `ENTITIES` /
  `ROW_FIELDS` (checked in `rows.ts:10-18`) or fixed lists; every value is a
  bound parameter; `sql.raw` is used only with constants in `schema.ts`.
- **Money.** Integers only, 1..`MAX_SAFE_INTEGER` (signed for the opening
  balance) in zod and in CHECKs; signs in `wallet_entries` are right (expense
  and transfer out minus, income and transfer in plus, lent principal minus,
  borrowed plus, collections plus, repayments minus); stash = earmark (changes
  available, not balance); loan outstanding = principal + charges - payments -
  write-offs. Views and `ledger.ts` agree (random-ledger test plus a
  hand-computed oracle in `ledger.test.ts`, which I re-did by hand).
- **Auth.** HS256 only, issuer and audience checked, expiry set, unknown users
  refused, secret of at least 32 characters, dev mode refused with
  `NODE_ENV=production`.
- **Limits.** Body 1 MB (413), at most 100 mutations, pull limit 1..1000,
  strict request shapes, text lengths capped.

## Would the tests catch a wrong change?

Mostly yes: the decide() table, replays, isolation of pull and push, paging,
restores, rules across rows, and balances (with an independent oracle) each
have a test that fails if the code is broken. Gaps: M1's values, S2's race,
S3's overflow, S4's host guard, N9's ID-addressed reads. The commit-order
guarantee and the single-statement pull cannot be tested on PGlite (one
connection); 03-sync section 15 already plans that test against a real
development PostgreSQL.
