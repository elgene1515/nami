# Stage 2 review: the web app (`apps/web`)

Reviewer: Garp. Date: 2026-12-22. Read-only review of `apps/web` (all of `src/`, `test/`, `index.html`,
`vite.config.ts`, `package.json`, both tsconfigs). Nothing was edited except this file.

## Verdict: fix first

Two must-fixes, both on the loan delete path: it can delete a loan's entries and then not delete the loan
(and say "Nothing was saved"), and a refusal the web does not recognise (the API's new `has_children`)
is reported as a successful save. Four should-fixes (a silent overwrite on a second Save, a duplicate on
retry, no request timeout, session changes in another tab). Five nits.

The core is sound: money parsing, `expect` on updates, batching, the conflict store across tabs, sign-out on
401 / `dataset_changed`, the device retry and XSS all check out (see "Checked and OK").

Checks run once, as allowed:
- `npm run typecheck`: clean (shared, api, web).
- `npm test`: 19 files, 263 tests, all passed (in-memory PGlite only).

Both ran on the tree as it was at 15:16, which already held part of Judai's stage 1 fixes in
`packages/shared` and `apps/api` (for example the `has_children` conflict and the thousands-only comma rule).
M2 below depends on that change.

---

## Must-fix

### M1. Loan delete: the entries go, the loan can stay, and the message says nothing was saved

- **Where:** `src/screens/Loans.tsx:220-224` (`remove()`), with `src/lib/save.ts:61-67` (message) and
  `src/screens/Loans.tsx:163` (the entry list given to the sheet).
- **What happens:** the delete is two separate saves: (1) delete every entry in the list loaded when the page
  opened, (2) delete the loan. Nothing undoes step 1 when step 2 does not go through.
- **Failure case A (delete_edited):**
  1. The phone changes the loan's principal after this page loaded.
  2. The user presses Delete in the browser: step 1 deletes all payments and charges.
  3. Step 2 comes back `delete_edited`. It is a one-mutation save, so `save.ts:67` says
     "Changed on another device after you deleted it. Nothing was saved; open Sync issues to choose." That is
     false: every entry was already deleted.
  4. In Sync issues the user picks the safe-sounding "Keep it". The loan stays, with no entries.
  - **Result:** the outstanding amount jumps back to principal + 0. Every wallet that received or paid an
    entry with a `wallet_id` changes balance. The entries are soft-deleted and the web has no way to bring
    them back.
- **Failure case B (stale list):** another device adds an entry after the page loaded. Step 1 does not know
  about it. With the API's new rule 9 (`apps/api/src/sync/push.ts:158-164`), step 2 answers
  `conflict / has_children`, which the web reports as saved (M2): it navigates to `#/loans`, and the loan is
  still there without its other entries. Without rule 9 (the API as reviewed in stage 1), the loan is deleted
  with a live entry under it (stage 1 S2).
- **Failure case C (network):** a network error while the second part of a long entry list is sent throws
  out of `save()`. The user only sees "Cannot reach the API…", not that part of the entries is already gone.
- **Suggested fix:**
  1. Move the flow into `src/lib/` (for example `deleteLoan(api, conflicts, loan)`) so it can be tested.
  2. Right before deleting, fetch the loan and its entries again. If the loan's M fields differ from the row
     the sheet shows, stop before deleting anything and say it changed on another device.
  3. Delete the freshly fetched entries, then the loan.
  4. If the loan delete does not go through (any conflict, rejection, deferral or exception), put the
     just-deleted entries back: send restores built from the rows the push returned, with
     `expect.deleted_at` set. Then tell the user plainly that nothing was deleted.
  5. Never show "Nothing was saved" after step 3 ran.
  6. Longer term (a design question for the user): a server-side loan delete that removes the loan and its
     entries in one transaction is the only fully atomic option.

### M2. An answer the web does not recognise counts as "saved" (fail-open)

- **Where:** `src/lib/save.ts:57-82` (the fall-through `return { kind: 'saved' }` at line 82), with
  `src/lib/conflicts.ts:32, 36` (`isReason` knows only three reasons).
- **What happens:** a result with `status: 'conflict'` and a reason other than `edit_edit` / `edit_deleted` /
  `delete_edited` is dropped by `conflictFromResult` (no Sync issue). It is not `rejected` and not `deferred`,
  so `save()` returns `saved`.
- **Failure case:** the API now sends `conflict / has_children` when a parent with live children is deleted
  (`apps/api/src/sync/push.ts:163`, `packages/shared/src/sync/merge.ts:13`). The loan delete is the web's
  only parent delete. It hits this and `useSaver.run` returns true: the sheet closes, the page goes to
  `#/loans`, and the loan was not deleted. The same happens for any status or reason added later.
- **Suggested fix:**
  - Treat every answer that is not `applied` / `unchanged` and not otherwise handled as a failure, using the
    server's `message` (for example a `rejected` outcome).
  - Handle `has_children` explicitly: "This loan has entries this page does not show (added on another
    device). Reload and try again."
  - Add a `save.test.ts` case with `{ status: 'conflict', reason: 'has_children' }` that expects anything but
    `saved`.

---

## Should-fix

### S1. Loan and stash edit sheets rebuild the update on the refreshed row: a second Save silently undoes another device's change

- **Where:** `src/screens/Loans.tsx:203` (`updateMutation('loans', loan, …)`, `loan` is the live prop from
  `Loans.tsx:90/163`) and `src/screens/Stashes.tsx:198` (same pattern; `stash` from `Stashes.tsx:78/170`).
  The trigger is `src/context.ts:83`: `run()` calls `refresh()` after every outcome, including rejected and
  deferred, while the form stays open (`context.ts:93`).
- **Failure case:**
  1. The user opens Edit loan; the form shows principal 5,000.00.
  2. The phone changes the principal to 6,000.00.
  3. The user changes the wallet and saves. The answer is `deferred` ("The linked wallet is not on the
     server…"). The lists reload and the sheet's `loan` prop now holds 6,000.00, while the form still says
     5,000.00.
  4. The user picks another wallet and saves again. `buildUpdate` diffs the form (5,000.00) against the new
     row (6,000.00) and sends `set.principal_minor = 500000` with `expect.principal_minor = 600000`.
  - **Result:** the server applies it, and the phone's change is silently undone, with no conflict. That is
    exactly the case `expect` exists to catch.
- **Not affected:** the transaction, wallet, category, loan-entry and stash-movement sheets. Each captures its
  row in state when it opens, so they are fine.
- **Suggested fix:** freeze the base row when the sheet opens, for example `const [base] = useState(loan)`
  and `updateMutation('loans', base, …)`, or carry the row in the parent's `sheet` state as Transactions
  does. The second Save then raises `edit_edit` as it should.

### S2. Save again after an unclear failure creates a duplicate

- **Where:** `src/lib/mutations.ts:32-37` (a new `newId()` row ID and a new mutation_id on every call),
  called fresh on each submit (for example `src/screens/Transactions.tsx:181`). Error path:
  `src/context.ts:95-97`; message: `src/api/client.ts:77`.
- **Failure case:**
  1. The API commits a new expense, and the answer is then lost: the connection resets, or the API process
     is stopped right after the commit.
  2. The sheet stays open with "Cannot reach the API at … Is it running?", which suggests nothing was saved.
  3. The user presses Save again. A new row ID and a new mutation_id go out, and the same expense is saved
     twice.
  - Updates and deletes are safe on retry: they answer `unchanged`.
- **Suggested fix:** after an unclear failure (network error, or the timeout from S3), keep the built
  mutation and resend it unchanged on the next Save. The push log replays it, and a create with an existing
  row ID answers `unchanged`. If the user edits the form after such a failure, reload first and build from
  what the server has. Do not just reuse the row ID with new values: `decide()` answers a create for an
  existing row with `unchanged`, and the new values would be dropped silently. Word the message so it says
  the change may or may not have been saved.

### S3. No request timeout: a hung API locks the open form

- **Where:** `src/api/client.ts:70-78` (no AbortController). While busy, the sheet cannot be closed:
  `src/ui.tsx:13-19, 21, 25` (Escape, backdrop and the close button are off) and `src/ui.tsx:106-111`
  (Cancel and Save are disabled). Same on `src/screens/SyncIssues.tsx:123-125` ("Sending…").
- **Failure case:** the API accepts the connection but never answers (a stuck transaction, a paused
  debugger, a busy PGlite queue). `busy` stays true. The user cannot close, cancel or retry; only a page
  reload gets them out.
- **Suggested fix:** an AbortController timeout in `request()` (for example 20 to 30 seconds) that throws
  `ApiRequestError(0, 'timeout', …)`, with a message saying the change may or may not have been saved. Ship
  it together with S2, because a timeout makes "answer lost after commit" more likely.

### S4. A sign-out or sign-in in another tab is not followed

- **Where:** `src/App.tsx:173-179` (the storage listener only watches the conflicts key);
  `src/api/client.ts:57-59` (the token is read from localStorage on every request); `src/api/client.ts:66`
  and `:169` (with no session, a 401 is thrown without `onSignedOut`).
- **Failure case A:**
  1. Tab 1 signs out and signs in as another user.
  2. Tab 2 still shows the first user's email and their conflict store, but sends the second user's token.
  - **Result:** the lists show the second user's data under the first user's header. Creates fail (they
    carry the first user's `user_id`). Conflicts from tab 2 are filed under the first user's key.
- **Failure case B:** tab 1 signs out. Every screen and save in tab 2 shows "Please sign in." and stays in
  the signed-in shell until the user finds Sign out.
- **Suggested fix:**
  - In `App`, also react to `storage` events for `nami.token` / `nami.user` (and `e.key === null`): reload
    `sessions.load()`; on null, go to the login with a notice; on another user ID, switch sessions (the Shell
    remounts by key).
  - Call `onSignedOut('expired')` on the no-session path in `request()` and `push()`.

---

## Nits

### N1. Detail screens are not keyed by ID: an open sheet survives Back/Forward between two stashes or loans

- **Where:** `src/App.tsx:217` and `:219` (Transactions is keyed at `:214`; these two are not).
- **Failure case:**
  1. History holds two stash pages next to each other (reachable only by typing or bookmarking URLs).
  2. With "Edit stash" open on stash A, the user presses Back to stash B. The component and its `sheet`
     state stay; StashSheet keeps A's form but now gets `stash = B`.
  - **Result:** Save writes A's name and target onto B. A "Set aside" sheet would create a movement for A
    while B is on screen.
- **Suggested fix:** `key={route.id}` on both screens (one line each).

### N2. The wallet color from data goes straight into an inline style

- **Where:** `src/screens/Wallets.tsx:43`. The contract allows any text up to 20 characters
  (`packages/shared/src/entities.ts:64`).
- **Failure case:** a color of `url(//x.example/a)` (from a phone build or a bad sync) makes the browser
  fetch an outside address every time the Wallets screen renders. This is not script injection: React sets
  it through CSSOM.
- **Suggested fix:** accept only `/^#[0-9a-f]{6}$/i` (in the contract, or in the web before use).

### N3. Totals can blank the whole page

- **Where:** `src/screens/Wallets.tsx:30, 34` (`sumMinor` throws `MoneyError` during render), and there is no
  error boundary (`src/main.tsx:6-10`). `src/screens/Transactions.tsx:51-54` sums with plain `+=` and no
  safe-integer check.
- **Failure case:** totals above about 90 trillion pesos, only reachable with the stage 1 S3 kind of data.
  React unmounts the root and the page goes blank.
- **Suggested fix:** an error boundary around `<main>`, and a total that shows "too large" instead of
  throwing.

### N4. A rejection hides conflicts filed in the same save

- **Where:** `src/lib/save.ts:57-60`.
- **Failure case:** in a multi-part save (the loan entries), one entry is rejected and another conflicts.
  The form shows only the rejection; the conflict goes to Sync issues unmentioned (only the header badge
  shows it).
- **Suggested fix:** add "N changes need your review in Sync issues" to the message when `found` is not
  empty.

### N5. "Keep this browser's" with no stored server row drops the conflict without sending anything

- **Where:** `src/lib/conflicts.ts:78` together with `:164-168`.
- **Failure case:** a conflict stored with `server: null` (the API does not send one today, but the type
  allows it). Pressing "Keep this browser's" answers `done`, removes the conflict and sends nothing. The
  user's values are lost while the screen says it worked.
- **Suggested fix:** only `done` when the server row already holds the user's values. With no row, answer
  `failed` ("Reload and choose again").

---

## Tests: would they fail if the code were wrong?

Strong:
- `save.test.ts`: "stops after a part with a problem" fails if the loop does not stop or the count is wrong.
- `conflicts.test.ts`: "across tabs" fails if `add()` writes from its cache instead of re-reading storage.
  `resolveKeepMine` pins `expect` per reason.
- `forms.test.ts`: pins `expect` = list values and the shared contract on creates.
- `web-flow.test.ts`: real two-browser conflicts against the in-process API, and form-to-totals arithmetic
  checked to the centavo.
- `client.test.ts`: covers 401 / `dataset_changed` sign-out, the device retry and the half sign-in.

Gaps (nit unless noted):
- **T1 (goes with M1):** the loan delete flow lives in `Loans.tsx` and is not tested.
  `web-flow.test.ts:147-149` types the two steps again by hand, so it still passes if `Loans.tsx` changes the
  order or drops a step. Nothing covers the second step failing.
- **T2 (goes with M2):** `save.test.ts` has no case for an unrecognised answer (`has_children`), a conflict
  inside a multi-part save, or a deferred answer.
- **T3:** no test for the no-session path (`client.ts:66`, `:169`) or for session changes from another tab.
- **T4:** no component tests at all, so S1 (base row), N1 (sheet across IDs), `useSaver` and `useLoad` are
  untested. Either move the logic into `src/lib/` functions that can be tested in Node, or add a small DOM
  test setup (that needs a new dev dependency: the user's call).
- **T5:** `forms.test.ts` has no "12,50" case. The shared parser now refuses it (`money.ts:45-47`); one
  web-level case would pin that for the forms.

---

## Checked and OK

- **XSS:** no `dangerouslySetInnerHTML`, `innerHTML`, `eval` or `document.write` anywhere in `src/` (grep).
  All user text is rendered as React text. `href`s are fixed `#/…` routes plus server UUIDs; the route ID is
  encoded with `encodeURIComponent` before use in a URL (`client.ts:150, 159`). The only data-driven style is
  N2.
- **Amounts and centavos:**
  - Forms parse with the shared `parseMoney`, which now accepts commas only as thousands separators, so
    "12,50" is refused instead of becoming 1,250.00 (stage 1 N6).
  - `minorToInput` round-trips (123450 to "1234.50"), including negatives and values under one peso.
  - The rules are right: positive, any (empty means 0) and optional-positive.
- **`expect` on updates:** `updateMutation` diffs against `wireRow` (drops `server_seq` and computed totals),
  sends only the changed fields with the list's values as `expect`, and checks the merged row with
  `validateRow`. Retrying an update or delete answers `unchanged`.
- **Batching:** parts of `MAX_BATCH`, in order. A later part goes only if every earlier answer was `applied`
  or `unchanged`. The partial-save wording is right for multi-mutation saves (apart from M1's
  one-mutation case).
- **Conflicts:**
  - "Keep mine" builds a new mutation with `expect` = the stored server row, for all three reasons.
  - `conflict_again` replaces the conflict with the newest server row; a rejection keeps it.
  - "Keep the other" only removes it locally.
  - The store is per user. `add`/`remove` re-read storage, and the cache reloads on the `storage` event.
  - Conflicts are dropped on sign-in to a new `dataset_id`.
  - `SyncIssues` catches exceptions and always clears `busy`.
- **Session:**
  - A 401 clears the session and signs out; so does `dataset_changed`.
  - `forbidden_device` renews the device ID and retries once. That is safe: the 403 comes before any write.
  - A failed `/api/me` leaves no half session.
  - The device ID survives sign-out, one per user.
- **Double submit:** Save, Delete, Archive and Keep are disabled while busy, and the sheet cannot be closed
  mid-save, so the result is always seen.
- **Stale data:** `useLoad` keys data by its deps and drops late answers (`alive`), so another loan's or
  stash's data is never shown. Lists reload after every save through `version`. Transactions is keyed by its
  route params.
- **Warnings, not blocks:** "below zero", "only X available" and "overpaid" are shown and do not block, as
  in `02-schema.md`.
