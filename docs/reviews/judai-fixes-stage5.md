# Judai's fixes for Garp's stage 5 review

Replies to `docs/reviews/garp-stage5.md`, 2026-12-23 (about 15:00). The
verdict was no must-fix, with two should-fix (S1, S2), three minor (M1 to
M3) and one nit (N1). All six are fixed.

The new tests for S1 and S2 were run on the old code first. Five of them
failed there (the upload order, the limits in the upload, the phone's old
queued delete, the API delete without the cost, and the `delete_edited`
case). The fixed files were then restored and confirmed by checksum.

## S1: "Upload this phone's data" leaves out the spending limits

**Fixed.**

- `apps/mobile/src/sync/reset.ts`: `UPLOAD_ORDER` now ends with
  `'spending_limits'`. Limits only point at categories, which come earlier.
- Tests, in `apps/mobile/test/stage5-phone.test.ts`, "Upload this phone's
  data":
  - `UPLOAD_ORDER` holds every entry of `ENTITIES` exactly once, and each
    entity comes after every entity it points at (from `REFERENCES`). A
    table added later without an upload place fails this test.
  - `uploadEverything` queues a limit's create after its category's
    create, and marks the limit pending.

## S2: a transaction delete queued on a stage 4 phone is refused after the update

**Fixed on the server, so frozen `sent_body` copies work too.**

- `apps/api/src/sync/push.ts`, new `withAddedFieldDefaults(m)`. It runs on
  every pushed change before `processMutation` and so before
  `cleanMutation`. The list `ADDED_FIELDS` holds the fields added after
  older apps could queue changes, with the only value those apps ever saw.
  For now that is just `transactions: { cost_minor: 0 }`.
- **Deletes only:** a delete whose `expect` lacks such a field gets that
  value. Everything else is returned as it is (same object): creates,
  updates, other tables, a delete that already has the field, and an
  `expect` of null, which `cleanMutation` still refuses.
- **The stage 5 expect check is not weakened:**
  - A stage 5 delete always sends `cost_minor` (`mutations.ts`, phone
    `outbox.ts`), and a field already present is never replaced.
  - Filling in 0 means "expects a cost of 0". So a cost set meanwhile on
    another device still gives `delete_edited`, and nothing is deleted.
  - Both cases have tests.
- **Updates queued on a stage 4 phone, checked:** they need nothing.
  - An update's `expect` holds only the fields it changes, and a stage 4
    app never changes `cost_minor`.
  - On the phone, `LINKED.transactions` (fields sent together) did not hold
    the cost in stage 4 either.
  - The merged row is checked as a whole after the merge, and the stored
    cost (0, or one set by another device) passes it.
  - Adding the cost to an update's `expect` would be wrong: an amount edit
    would then conflict with a cost edit from another device.
  - Test: an amount and note update with no cost in `expect` is applied,
    and keeps the cost another device set.
- **Creates** already get `cost_minor` 0 from `CREATE_DEFAULTS`.
- **Tests:**
  - `apps/api/test/stage5.test.ts`, "changes queued on a stage 4 phone,
    sent after the update" (5 tests):
    - a delete without the cost is applied while the cost is 0;
    - it is `delete_edited` (fields include `cost_minor`) once another
      device set a cost;
    - a stage 5 delete that expects the wrong cost is still a conflict;
    - the update case;
    - a unit test of `withAddedFieldDefaults`, showing what it leaves
      alone.
  - `apps/mobile/test/stage5-phone.test.ts`: a delete whose outbox
    expectation has the cost removed (as a stage 4 phone recorded it) syncs
    with no sync issue, and a fresh phone sees it gone with the balance
    back.
- **Docs:** `docs/03-sync.md`, section 13, the stage 5 notes.

## M1: the README "Still open (to decide)" item is out of date

**Fixed.** README, "Limits on `/auth`": the item is now "Signing up again
with the same email (decided in stage 5)". It says:

- While a sign-up waits for its code (unused, tries left, not expired, so
  at most 15 minutes), only the PC that runs the API may replace it.
- Other devices get `409 signup_waiting`, with the minutes left.
- One route is left: use up the code's 5 tries with wrong codes, and then
  sign up again. The wrong-code window caps it at 2 replacements an hour
  and 4 a day from other devices, and none once their window is full (no
  new code is sent).
- On the cable route only a program on the PC or an app on the cabled
  phone could try it.

## M2: the stash delete question leaves out a wallet whose share is negative

**Fixed in the shared text, which both apps use.** The web goes through
`apps/web/src/lib/stashDelete.ts`; the phone screen calls
`stashDeleteText` directly.

- `packages/shared/src/analytics.ts` `stashDeleteText`:
  - The total now counts every wallet.
  - With no negative share, the wording is unchanged ("It still holds
    ₱25.00, which goes back to each wallet's available balance: ₱20.00 to
    Cash, ₱5.00 to Bank.").
  - With a negative share it says what each available balance does, for
    example: "It holds ₱50.00 in all. Deleting it changes what is
    available in each wallet (the balances stay): ₱100.00 more in Cash and
    ₱50.00 less in Bank. Less means more was taken out of the stash into
    that wallet than was set aside from it."
  - Wallets come largest amount first, so the web and the phone read the
    same.
- Comments updated in `apps/web/src/lib/stashDelete.ts` and
  `apps/mobile/src/screens/Stashes.tsx`.
- **Tests:**
  - `packages/shared/test/stage5.test.ts`: Garp's example (₱100 in from
    Cash, ₱50 out into Bank), and a stash with only a negative share
    ("-₱7.00 in all").
  - `apps/web/test/stage5-web.test.ts`, against the real API in memory:
    the question for ₱30 in from Cash and ₱10 out into Bank. After the
    delete, Cash has ₱30 more available and Bank ₱10 less, exactly as the
    question says.

## M3: the simulation does not exercise the new field or table

**Fixed.** `apps/mobile/test/simulation.test.ts`:

- **Costs:**
  - new transactions get a random cost (none 60% of the time, else ₱0.25
    to ₱5.00);
  - an edit changes the amount, the cost or the note;
  - the sheet left open may edit the cost;
  - the stale-sheet check now also covers `cost_minor`.
- **Limits:**
  - a new action creates a limit (any period, sometimes on an expense
    category, dates for "range", sometimes a name);
  - another edits one (amount, category, period with its dates, or name);
  - another deletes one;
  - these run next to the existing category deletes, which move or delete
    limits.
- **Checks after each run:**
  - the snapshot check already covered every entity, the limits too;
  - the phones' totals now include each limit's spending and level (for
    2026-12-15, a Tuesday among the random days, so week windows count
    some of them);
  - the phones must equal a fresh phone, and the API's
    `/api/spending-limits` must give the same spending;
  - the balance check against `/api/wallets` covers the cost, because the
    phones' ledger and the server view both count it.
- **A new final test** checks that the runs really set costs, created
  limits and deleted limits.
- **Runs:** 40 seeds pass (42 tests with the two final checks), and the
  default 3 seeds in `npm test` pass too.

## N1: the APK version was not raised

**Fixed.**

- `apps/mobile/app.json`: `version` is `0.5.0` and `android.versionCode`
  is 2.
- **README:**
  - The "Older app versions are refused" paragraph of the Stage 5
    checklist names the new version and build number (stage 4 was `0.4.0`
    / 1), and says deletes queued before the update go through.
  - "Update it later" step 1 says stage 5 already set them, so the first
    stage 5 build skips that step; the example version is now `0.5.1`.
  - Checklist item 12 says the phone's app info shows 0.5.0.
- Test: `apps/mobile/test/polish-phone.test.ts` checks `0.5.0` and 2.

## Checks

| Check | Result |
|---|---|
| Typecheck (`npm run typecheck`) | exit 0 |
| `npm test` | 45 files, 584 tests pass. The README count is 584 |
| Simulation (`NAMI_SIM_SEEDS=40`) | 42 pass |
| Web build | OK |
| Offline bundle check (`EXPO_NO_TELEMETRY=1 EXPO_OFFLINE=1`) | OK |
| Scans of both builds (secrets, keys, mail or database settings, internal addresses) | clean |

No `.env*` file was opened. `apps/api/.data` and `dev-outbox` were not
touched. No server, install, prebuild, Gradle, git, network or email was
used.

## For the user

Nothing new to do beyond the stage 5 steps:

1. Restart the API so it runs the fixed push code (migration 0006 is
   unchanged).
2. Reload the web page.
3. Reload the app in Expo Go.

The next APK build is version 0.5.0 (build 2).
