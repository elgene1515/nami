# Garp's review of stage 5 (2026-12-23, about 14:55)

Read-only review of stage 5, built by Judai and approved by the user at
13:37. I judged it from the code and the tests, not from Judai's notes.
Nami has no git, so I found the changed files by their modified times
(after 13:37).

**Verdict:** no must-fix. Two should-fix (S1, S2), three minor (M1 to M3)
and one nit (N1). The money math, the new migrations, the old-build
refusal, the paging and the sign-up rule are correct.

## Findings

### S1 (should fix): "Upload this phone's data" leaves out the spending limits

- **Where:** `apps/mobile/src/sync/reset.ts:13`, used at `:63`.
- **What:** `UPLOAD_ORDER` lists the seven stage 4 tables, but not
  `spending_limits`. After a server reset (409 `dataset_changed`), "Upload
  this phone's data" queues every local row as a create, except the limits.
  - The limits stay on the phone, still marked synced with their old
    `synced_seq`.
  - The new server never gets them, so the web does not show them.
  - A later edit on the phone sends an update for a row the server does not
    have.
  - The list is typed `readonly Entity[]`, so typecheck cannot catch a
    missing table. No test checks it.
- **Fix:**
  1. Add `'spending_limits'` after `'categories'` (limits only point at
     categories). For example, put it last.
  2. Add a test that `UPLOAD_ORDER` holds every entry of `ENTITIES` exactly
     once.

### S2 (should fix): a transaction delete queued on a stage 4 phone is refused after the update

- **Where:**
  - `packages/shared/src/sync/validate.ts:45, 91-93`: a delete must expect
    every meaning field;
  - `apps/mobile/src/repo/outbox.ts:197`: the expectation is recorded when
    the row is deleted;
  - `apps/mobile/src/sync/push.ts:100`: it is sent as recorded, or as
    frozen in `sent_body`.
- **What:**
  - A stage 4 phone recorded its delete expectations without `cost_minor`,
    because the field did not exist then.
  - Stage 5 tells the user such a phone "keeps saving offline; its changes
    sync once the app is updated" (README 769-770, `protocol.ts:13-17`). The
    phone syncs only at home, so pending changes at update time are likely.
  - After the update, every queued transaction delete is answered `rejected`
    (`expect: missing cost_minor`). It is parked as a sync issue with that
    technical message.
  - The transaction stays live on the server and on the web, but is deleted
    on the phone, so balances differ between devices until the user acts.
  - Retrying sends the same frozen body.
  - Updates and creates are fine: an update expects only its own fields, and
    a create gets `cost_minor` 0 from `CREATE_DEFAULTS`.
- **Fix (small, server side, so frozen bodies work too):**
  - In `apps/api/src/sync/push.ts`, before `cleanMutation`, give a
    `transactions` delete whose `expect` lacks `cost_minor` the value
    `cost_minor: 0`.
  - This is safe: every stage 5 client sends it (`mutations.ts:59`,
    `outbox.ts:197`), and an older phone only ever saw 0.
  - Add a test: a delete body without `cost_minor` in `expect` is applied on
    a row whose cost is 0. With a cost set by another device it is
    `delete_edited`.

### M1 (minor): the README "Still open (to decide)" item is out of date

- **Where:** `README.md:468-474`.
- **What:** It still says a new sign-up "from any device" replaces a
  waiting one, about once a minute. Item 9 decided this:
  - Other devices now get `409 signup_waiting` while the code works
    (`accounts.ts:408-416`).
  - One way remains: `liveSignUpCode` counts a code with 5 tries used as not
    working (`:460`). So someone can use up its 5 tries with wrong codes and
    then replace the sign-up.
  - That route is bounded by S1: at most 2 an hour and 4 a day from other
    devices, and none once their window is full.
- **Fix:** rewrite the item along those lines, or drop it.

### M2 (minor): the stash delete question leaves out a wallet whose share is negative

- **Where:** `packages/shared/src/analytics.ts:483-486` (`stashDeleteText`).
- **What:**
  - Taking out more than a wallet's share is only a warning
    (`apps/web/src/screens/Stashes.tsx:344`). For example: put in ₱100
    from A, take out ₱50 into B.
  - The stash then holds ₱100 in A and -₱50 in B.
  - The question says "It still holds ₱100 ... ₱100 to A", but the stash
    holds ₱50 overall, and B's available balance goes down by ₱50.
- **Fix:** keep the positive list, but take the total from all wallets.
  For a negative share, add "and ₱50 less available in B".

### M3 (minor, tests): the simulation does not exercise the new field or table

- **Where:** `apps/mobile/test/simulation.test.ts`.
- **What:**
  - The two-phone random simulation (I ran 40 seeds; all passed) never sets
    a cost and never touches a limit.
  - The stage 5 tests cover these one by one, but not random offline edits
    on two devices.
  - A random cost on transactions would also check the ledger and server
    views under conflicts. A limit created, edited and deleted alongside
    category deletes would also help.

### N1 (nit): the APK version was not raised

- **Where:** `apps/mobile/app.json:5, 12`.
- **What:** The version is still `0.4.0` / `versionCode 1`, but the README
  says a stage 4 APK must be built again (770-771).
  - `adb install -r` accepts the same code, so nothing breaks.
  - The README's own "Update it later" step says to raise it.
- **Fix:** use `0.5.0` and `2`, so the two builds can be told apart on the
  phone.

## Checked and OK

### Money math (cost in every balance path)

- **Ledger:** `payingDelta` (`ledger.ts:68-71`) gives:
  - expense and transfer: -(amount + cost);
  - income: amount - cost;
  - the receiving wallet of a transfer: +amount (`:84-86`).
- **Server:** the `wallet_entries` view in 0006 (lines 39-63) has the same
  rule, with the same columns, so `wallet_balances` and `/api/wallets` follow.
- **Phone:** balances come from `walletSummaries(ledgerInput)` over every
  column, including cost.
- **Stash available** is balance minus stashed on both sides, so the cost
  counts.
- **Analytics:**
  - `flowRows` and `/api/summary` add one `cost` row per month, all kinds;
  - `monthNet` is income - expenses - costs, which matches the balances;
  - `flowTotals` spending is expenses + costs;
  - top spending gets a "Costs (fees)" part.
- **Limits:**
  - `limitSpent` (`limits.ts:84-98`) and the SQL in `/api/spending-limits`
    (`read.ts:233-237`) give the same sum: expense amounts plus every cost,
    in the category when one is set;
  - the windows are right (Monday-based weeks, month ends, ranges);
  - amber from 80%, red only above 100%;
  - the bars also say "Near the limit" or "Over by ₱x", and carry an aria
    label, so the state never rests on colour alone.
- **Forms:**
  - cost is 0 or more, and amount + cost stays within the safe range (also
    `tx_cost_chk`);
  - the "below zero" warning uses `payingChange`.

### Migrations (additive, safe on stage 4 data)

- **API 0006:**
  - new table;
  - `ADD COLUMN cost_minor bigint DEFAULT 0 NOT NULL`;
  - a CHECK that every existing row passes (amount + 0);
  - `CREATE OR REPLACE VIEW` with the same columns;
  - a trigger and row-level security for the new table.
- **Phone 0002:** a plain `ADD COLUMN ... DEFAULT 0 NOT NULL` and a new
  table. It is bundled in `migrations.ts` with its journal entry.
- **Old rows:** they keep their `server_seq`, which is right: every device
  reads a missing cost as 0.

### Sync of the new field and entity

- **The cost field:**
  - `cost_minor` is an M field, a create may leave it out (default 0), and
    the whole row is checked after a merge (`push.ts:162`);
  - two devices changing amount and cost merge, and the CHECK still guards
    the sum.
- **Spending limits:**
  - they are in `ENTITIES`, `SYNCED_TABLES`, `REFERENCES` (category) and
    `CHILDREN`;
  - the server refuses a category delete while a live limit points at it,
    and a limit on an income category (`push.ts:346-350`);
  - the phone sends period, dates and category together (`LINKED`).
- **Stash delete:**
  - the phone queues the movement deletes before the stash, in one
    transaction (`actions.ts:28-37`);
  - the web uses the same all-or-nothing `deleteWithChildren` as loans.
- **Category delete:** limits are moved, or deleted with "No category", on
  both apps. The web brings back the limits it deleted if a later step
  fails.
- **Other entity lists:** the only list that misses the new table is S1.

### The old-build refusal (it cannot lock out current builds)

- `SCHEMA_VERSION` and `OLDEST_SAFE_SCHEMA_VERSION` are both 3 in one
  shared file, and both apps send `SCHEMA_VERSION`.
- `devices.ts:46` and `config.ts:94` only ever raise the floor, so an old
  `.env` value cannot lower it.
- Only a `MIN_SCHEMA_VERSION` above 3 would refuse the current builds, as
  before. See S2 for what queued changes need.

### Paging and search over every match

- **Web:**
  - `allTransactions` reads every page of 1000 with a strict cursor (date,
    `created_at` cut to the millisecond, id) that matches the sort order.
    `normalizeTimestamp` also cuts, so no row repeats or goes missing.
  - Search, totals and History work on all matches; only the list is cut
    into pages of 50, and the page goes back to 1 when the choice changes.
- **Phone:**
  - it reads every row of the period from SQLite, with no cap, and shows
    50 more as you scroll;
  - "Show more" is there in case the scroll event never fires.

### The sign-up replacement rule

- **Other devices:** from another device, a sign-up whose code still works
  (unused, not expired, tries left) gets `409 signup_waiting`. The check
  runs after a row lock, so two requests at once cannot both pass.
- **The PC** can always replace one.
- **Rows that are not waiting** behave as before: older user rows without
  a password, and expired codes.
- **The answer is clear:** it gives the minutes left, and the sign-in
  screens' "Enter the code from the email" path finishes the sign-up.

### Nothing legitimate breaks

- **New routes and parameters:** the routes are GETs without a body, and
  the new parameters (`has_cost`, `after`) are optional.
- **Unchanged:** CORS, the Origin gate, the JSON rule and the `/auth` limit.
- **Default:** `/api/transactions` still defaults to 200 rows.

### Judai's own choices

- **Floor of 3:** right; it prevents wrong balances without a word.
- **Where limits are edited** (Transactions on the web, Activity on the
  phone): fine, and Home shows them.
- **Weeks Monday to Sunday:** fine, and it is said in the form and on the
  cards.
- **No CHECK on cost on the phone:** acceptable. SQLite would need a table
  copy, local writes go through the shared schema, and pulled rows are
  checked by the server.
- **Category delete moves or deletes its limits:** sensible. A limit on
  "No category" would count all spending.

### Names and pictures

- **The NAMI name:** `app.json` `name` is "NAMI" and the web title is NAMI.
  The slug, package and bundle ID are unchanged.
- **The light logos are unchanged:**
  - `nami.png` is still 802x615 (rewritten at 13:55 by `make-icons.mjs`,
    same size);
  - `nami-original.png` was not touched (11:37).
- **The dark logo** (`nami-dark.png`, 876x689) has a faint light edge.
- **Not checked:** I did not check the sign-in L-shape layout by eye.

## How I reviewed

- **I read:**
  - the shared files: ledger, entities, limits, analytics (flows, stash
    delete text), folds, account greeting, forms (cost), the sync fields,
    the validator and merge rules, and protocol;
  - the API: migration 0006 and its journal, `read.ts` (transactions
    paging, summary, limits), `push.ts` (checks, children), `devices.ts`,
    `config.ts` (floor), `accounts.ts` (register, `liveSignUpCode`) and
    `db/rows.ts`;
  - the phone: migration 0002, `migrations.ts`, the schema, queries,
    actions, outbox, sync push and reset, and the Transactions screen;
  - the web: `client.ts` (`allTransactions`), the Transactions screen,
    paging, `parentDelete`, `stashDelete`, `categoryDelete`, the
    `LimitBar` chart and Home;
  - the README stage 5 parts.
- **I ran:**
  - `npm run typecheck`: exit 0;
  - `npm test`: 45 files, 572 tests, at 14:49;
  - the simulation with `NAMI_SIM_SEEDS=40`: 41 tests passed, at 14:51.
- **I did not touch:**
  - any `.env*` file;
  - servers, builds or installs;
  - git, the network or email;
  - `apps/api/.data` or `dev-outbox`.
- **I changed no code.** The `code-review` skill was not run, because it
  needs git.

## Re-check (2026-12-23, about 15:12)

**Verdict: OK.** S1, S2, M1, M2, M3 and N1 are fixed. No new findings.

### S1: the upload order

- `apps/mobile/src/sync/reset.ts:13` now ends with `'spending_limits'`,
  after `'categories'`.
- `stage5-phone.test.ts:159-178` checks three things:
  - the list holds every entity once;
  - each entity comes after the ones it points at;
  - "Upload this phone's data" queues a limit after its category and marks
    it pending.

### S2: deletes queued before the update

- `withAddedFieldDefaults` (`apps/api/src/sync/push.ts:88-100`) runs on each
  mutation before its savepoint (`:66`). It changes only:
  - a `transactions` delete;
  - with a non-null `expect`;
  - that has no own `cost_minor` key.

  Then it adds `cost_minor: 0` on a copy. Anything else is returned
  unchanged, which the test at `stage5.test.ts:316-329` checks.
- **Stage 5 clients are checked exactly as before.** They always send
  `cost_minor` in a delete's `expect` (`mutations.ts:59`, `outbox.ts:197`),
  so nothing is filled in for them. A stage 5 delete expecting the wrong
  cost is still `delete_edited` (`stage5.test.ts:294-301`).
- **The `delete_edited` conflict still holds** for an old delete. With a
  cost set meanwhile on another device, the filled-in 0 does not match, so
  it is `delete_edited` on `cost_minor` and nothing is deleted (`:283-292`).
  With the cost still 0, it is applied (`:273-281`). The phone test
  (`stage5-phone.test.ts:181-199`) runs this end to end, with no sync issue
  left.
- **Judai's claim about stage 4 updates is right.**
  - A stage 4 update expects only the fields it changes (`validate.ts:98-101`,
    non-display fields of `set`).
  - The phone's linked fields for transactions don't include the cost.
  - A stage 4 app never changes `cost_minor`.
  - A restore expects only `deleted_at`.
  - Creates get 0 from `CREATE_DEFAULTS`.
  - The merged row is still checked whole, and the test at `:303-314` shows
    the stored cost is kept.
- **Optional, not needed:** the same idea would cover a stage 3 wallet
  delete without `account_number`. Such a queue would already have been
  refused at stage 4, so I see no need.

### M1: the README

- `README.md:468-479` now describes the stage 5 rule.
- It also covers the one way left (using up the code's 5 tries), capped by
  the wrong-code window at 2 an hour and 4 a day. That matches
  `accounts.ts:408-416, 460`.

### M2: the stash question (`analytics.ts`, `stashDeleteText`)

- **Zero shares:** left out (`stashByWallet` drops them). With nothing
  left, it says "It holds no money".
- **Only positive shares:** the old wording, with the total of all wallets.
- **Any negative share:**
  - It says "It holds ₱X in all", then "₱a more in A and ₱b less in B" and
    one line that explains "less".
  - The directions are right. Deleting frees a positive share, so more is
    available. A negative share is given back, so less is available.
  - A total of 0 or below is shown as it is, for example -₱7.00. Taking out
    more than the stash holds is only a warning, so that can happen, and
    the wording stays true.
- Tests: `packages/shared/test/stage5.test.ts:308-323`.

### M3: the simulation

The random runs now exercise costs and limits:

- costs on create, on edits and in sheets left open;
- limits created, edited (amount, category, period and dates, name) and
  deleted next to category deletes;
- at the end, the balances with costs, and each limit's spending, on both
  phones equal the server;
- the API's own SQL (`/api/wallets`, `/api/spending-limits`) agrees.

A final test checks that the runs really set costs and created and deleted
limits (`simulation.test.ts:335-338`).

### N1: the APK version

- `app.json` is now `0.5.0` / `versionCode 2`.
- README 777, 847 and 1055 say so, and the "Update it later" step is
  skipped for the first stage 5 build.

### Nothing else broke

- The changed comments in `stashDelete.ts` and the phone's `Stashes.tsx`
  are comments only.
- **I ran:**
  - `npm run typecheck`: exit 0;
  - `npm test`: 45 files, 584 tests, at 15:10;
  - the simulation with `NAMI_SIM_SEEDS=40`: 42 tests passed, at 15:11.
- **I did not touch:** any `.env*` file, servers, builds, installs, git,
  network, email, `apps/api/.data` or `dev-outbox`. I changed no code.
