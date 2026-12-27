# Garp's review: stage 3, the phone app (2026-12-23)

**Verdict: fix first.** 1 must-fix, 4 should-fix, 3 nits. The fixes from my
re-check (R1, N2, R2, R4, R5, R6, R7) and the web CSS fix are all OK.

The phone's sync core is careful work: a row and its outbox entry are saved
together, a body is frozen before it is sent, a pull page and its cursor are
saved together, refused creates take their children with them, and the reset
paths never wipe unsynced work without asking. The must-fix is in how the
screens hand a form to the outbox, not in the sync engine.

## How I checked

- Read: everything in `apps/mobile` (src, test, scripts, drizzle, app.json,
  package.json), the API changes (`sqlstate.ts`, `push.ts`,
  `recheck.test.ts`), the web changes (`loanDelete.ts`, `categoryDelete.ts`,
  `retry.ts`, `context.ts`, `index.html`, `styles.css`, `forms.ts`, tests),
  `packages/shared/src/forms.ts` and its `package.json`, the root
  `package.json` and `vitest.config.ts`, the README section "Test on your
  phone (stage 3)", the stage 3 notes in docs 01 to 04, and
  `docs/security-check.md` run 4.
- Ran once each, from the Nami folder: `npm run typecheck`: no errors.
  `npm test`: 25 files, 348 tests passed (07:45).
- Not done, by the brief's rules: no `.env*` file opened or searched, no
  server or dev server, no bundle check, no install, no git, no network.
  Every finding below was traced in the code; none was run as a new test
  (I may not write code).

## Findings

### M1 (must-fix): saving a form can silently undo another device's change

Where:
- `apps/mobile/src/repo/outbox.ts:108-120`: `updateLocal` compares the patch
  with the row as it is in the database now (`before`), and `recordUpdate`
  uses that same row as `expect`.
- Every edit sheet passes the whole form, built once from the row it opened
  with: `screens/Transactions.tsx:72-74` and `:84`, `Wallets.tsx:86-88` and
  `:97`, `Categories.tsx:51` and `:63`, `Loans.tsx:109`, `:118` and `:193`,
  `Stashes.tsx:112`, `:121` and `:180`.

What goes wrong: a sync runs while a sheet is open (every 60 seconds, on
return to the app, when the connection comes back) and pulls another
device's change to that record. The user then changes something else and
taps Save. Every field the other device changed now differs between the
stale form and the database, so it counts as "changed": the old value is
written back, with `expect` set to the other device's new value. The server
sees `expect` equal to what it has, so it applies it. No conflict appears
on either device, and the other device's edit is gone everywhere.

Example (the README's own E1 case): phone A opens the edit sheet of a
₱100.00 expense and switches to the banking app to check the receipt. On
the web, the amount is changed to ₱130.00. Phone A comes back to the
foreground, syncs, and pulls ₱130.00. The user only edits the note and
saves. The phone sends `amount_minor: 10000` with `expect: 13000`; the
server applies it; the amount is ₱100.00 everywhere and nobody is told.

The web does not have this problem: it builds the update against the row
the form was opened with (`buildUpdate(entity, before, patch)` in
`packages/shared/src/sync/mutations.ts:31-49`).

Suggested fix: give `updateLocal` the row the form started from (the
sheet's `tx`, `wallet`, ...) as the base. Changed fields are the ones where
the form differs from that base, and `expect` holds the base's values. If
the database now differs from the base on a field the user changed, either
let the push answer `edit_edit` (the normal path), or tell the user at once
that the record changed while the form was open. The Archive buttons
(`Wallets.tsx:102`, `Categories.tsx:67`, `Loans.tsx:122`,
`Stashes.tsx:125`) read `archived_at` from the same old row; that is a D
field, so it is only a wrong toggle, not lost money, but the same base
would fix it.

Test to add: snapshot a row, pull another device's change to field X, save
the full stale form with only field Y changed: X must keep the other
device's value. Then the same with X changed in the form too: `edit_edit`.
The simulation (`test/simulation.test.ts:70-90`) edits through `p.edit`
with only the changed field, so it cannot catch this; a "full form from a
stale row" action there would.

### S1 (should-fix): a link to a new parent can jump ahead of that parent's create

Where: `apps/mobile/src/repo/outbox.ts:76` (an edit after an unsent create
adds nothing; the create sends the row as it is at send time) and `:77-82`
(an edit is folded into an older unsent update). Together with
`src/sync/push.ts:31-45` (batch order is outbox order) and
`src/sync/engine.ts:247` (a deferred entry is skipped for the rest of the
run).

What goes wrong: both rules move a new link into an outbox entry that is
older than the new parent's create. The server then sees the child before
the parent and answers `deferred` (`parent_missing`), and the child waits
for the next sync. On its own that is a delay. Combined with a delete of the
old parent in the same push, it becomes a false conflict.

Example, all offline: the user edits the note of transaction T in category
A (outbox 1: update T). They create category B (outbox 2: create B). They
delete A and move its transactions to B (`deleteCategoryWithMove`,
`actions.ts:45-52`): T's move is folded into outbox 1, then outbox 3 is
"delete A". The push sends [update T, create B, delete A]. The server
defers T (B is not there yet), creates B, and refuses to delete A because
T is still in A on the server (`has_children`). The phone shows A again
with "Not deleted: it still has entries", although the user moved
everything out of it. T moves on the next sync, and the user has to delete
A a second time. Simpler case: add an expense in wallet W1, add wallet W2,
move the expense to W2, all offline: the expense is deferred and stays
"waiting to sync" until the next run.

Suggested fix (either):
- In `recordUpdate`, do not fold a change of a link field into an older
  entry when the row it now points at still has a queued create with a
  higher `seq`: add a new update entry instead. For an unsent create, store
  its body at that moment (freeze it, as `freezeBatch` would) and add the
  link change as a separate update after the parent's create.
- Or in `buildBatch`, when an entry's row points at a row whose create is
  still queued later, take that create into the batch first (it has no other
  dependency than its own parents).

Also worth doing: after a batch in which something was applied, give the
entries deferred in this run one more try instead of waiting for the next
sync. Test to add: the A/B/T example above must end with A deleted and no
sync issue.

### S2 (should-fix): the old sync engine keeps running after sign-out, sign-in or an address change

Where: `apps/mobile/src/state/AppContext.tsx:76-83` (`stopPhone` stops the
scheduler and the screen updates, not the engine), `:100` and `:108` (every
engine reads the one shared `token.current`), `:113` with `:86-95` (the
"expired" callback of any engine, old or new, changes the current session
and calls `stopPhone`), `:175-180` (`signOut`).

What goes wrong:
1. Likely: the user signs out while a sync is running. The old engine's next
   request has no token, fails with 401 at once (`sync/api.ts:68-71`), and
   calls `expired`: the signed-out user's session (without token) is saved
   back to secure storage, and the sign-in screen says "The sign-in expired"
   after a deliberate sign-out.
2. Rare but messy: a request is slow, and the user signs out and signs in
   as another email before it returns. The old engine's next request carries
   the new user's token. Its push is refused by the server (`user_id`
   check), so the old user's unsynced changes turn into "The server refused
   this change" issues on the old database; its pull copies the new user's
   rows into the old user's database and moves that database's cursor into
   the other user's sequence. A late 401 from the old engine would also stop
   the new user's phone.
3. "Save address" (`:181-187`) starts a second engine on the same database
   while the first may still be running. Today this is harmless (frozen
   bodies and the mutation log make the double send a replay), but two pulls
   can move the cursor backwards.

Suggested fix: give each engine its own token holder (an object created in
`startPhone`, cleared by `stopPhone`), add an `engine.stop()` that makes the
run end before its next request, and ignore `onSignedOut` from an engine
that is no longer the current one.

### S3 (should-fix): a sync issue does not show everything that "Keep the other" throws away

Where: `apps/mobile/src/screens/SyncIssues.tsx:46` shows `c.fields` (only
the fields that clashed) whenever the list is not empty. `mine` holds every
field of the refused change and of the row's later queued changes
(`src/sync/push.ts:129-131`), and "Keep the other" just closes the issue
(`src/sync/resolve.ts:100-102`), so all of `mine` is dropped.

Example: the user changes an expense's amount and note in one save; another
device changed the amount. The card shows only the amount. "Keep the
other" also drops the note, which the user never saw on the card.

The web shows every field of `mine` and highlights the clashing ones
(`apps/web/src/screens/SyncIssues.tsx:71`). Suggested fix: do the same on
the phone.

### S4 (should-fix): the README's main phone route opens the PC on whatever network it is on

Where: `README.md:176-178` (set the Wi-Fi profile to Private), `:179-199`
(`HOST=0.0.0.0`), `:208-214` (allow Node.js through the firewall),
`:218-223` (Expo's server on port 8081); against `:282-286` ("Do not change
the company network or firewall settings") and
`docs/04-local-and-deploy.md:153-157` (USB + `adb reverse` is "(pick)",
same Wi-Fi is "Last choice").

What goes wrong: the steps under "Once" and "Each time" do not say "home
Wi-Fi or your own hotspot only" at the point where they change the network
profile and the firewall. On a work PC on company Wi-Fi, following them in
order changes a company network setting and makes the API (port 8787) and
Expo's development server (port 8081, which serves the app's code) reachable
from the whole company network. The warning to leave company settings alone
only comes later, in the fallback section.

Suggested fix:
- Make USB + `adb reverse` the first route, as docs/04 already decides: the
  API stays on 127.0.0.1, no `.env` change, no firewall prompt. The steps at
  `README.md:293-300` are correct (`--localhost` passes through
  `scripts/expo.mjs` to the Expo command line; `exp://127.0.0.1:8081`; API
  address `http://127.0.0.1:8787`).
- Same Wi-Fi second, with the condition up front: only on home Wi-Fi or the
  phone's own hotspot; never change the profile of a company network.
- Say that the connection is plain `http`: the sign-in code, the tokens and
  the data cross the Wi-Fi unencrypted.
- After testing, besides removing the two `.env` lines, remove the
  firewall rule too: allowing "Node.js" covers every Node program on the PC,
  not only Nami, until it is removed (Windows Security, "Allow an app through
  firewall").
- Bring docs/04's table in line with whatever order the README keeps.

### Nits

- **N1.** `AppContext.tsx:181-187`: "Save address" starts syncing with the
  current token against the new address without checking it first. A typo
  that hits another device on the network would receive the bearer token.
  Suggest: run the same `/health` check first, and ask for a new sign-in
  when the host changes.
- **N2.** `screens/Settings.tsx:66` and `sync/reset.ts:56-57`: "Upload this
  phone's data" has no confirmation and drops the open sync issues (the
  user's held changes) without saying so, while "Download fresh" lists what
  would be lost. Suggest the same list and an OK/Cancel.
- **N3.** `README.md:219-221`: "nothing is sent to Expo" is true of the
  Expo command line on the PC (`EXPO_NO_TELEMETRY`, `EXPO_OFFLINE`). Expo Go
  is Expo's own app on the phone, and what it contacts is outside Nami's
  code and this review. A half-sentence saying so would keep the claim exact.

## Re-check of the earlier findings

| Item | Result | Where |
|---|---|---|
| R1 | OK. Only class 22, 23502 and 23514 reject a single change; 23505, 23503 and the rest fail the push so it is retried. The test makes a real 23505 (counter behind), gets 500, repairs, and the same mutation then applies (not logged as refused) | `apps/api/src/db/sqlstate.ts:35-40`, `apps/api/test/recheck.test.ts:10-40` |
| N2 | OK. A `mutation_id` already used for another row is refused plainly, not logged, and the first change still replays. The phone never reuses IDs ("Try again" makes new ones) | `apps/api/src/sync/push.ts:101-112`, `recheck.test.ts:50-69`, `apps/mobile/src/sync/resolve.ts:53-55` |
| R2 | OK. Transactions of the other kind go to "No category" and are counted, on the web and on the phone | `apps/web/src/lib/categoryDelete.ts:46-49, 62-63`, `apps/mobile/src/repo/actions.ts:45-49`, `apps/web/test/themes-categories.test.ts:112` |
| R4 | OK. Only entries this run deleted (or may have, when the answer was lost) are brought back; the undo asks the server what is live | `apps/web/src/lib/loanDelete.ts:42-61, 100-117`, `apps/web/test/review-web.test.ts:143` |
| R5 | OK. After an unclear Save, a different action gets the neutral "may or may not have gone through" message | `apps/web/src/context.ts:82-85`, `apps/web/src/lib/retry.ts:20-21` |
| R6 | OK. When storage is blocked the choice stays empty, so the system dark check runs | `apps/web/index.html` (no-flash script) |
| R7 | OK. The loan-delete undo is tested against the real in-process API | `apps/web/test/review-web.test.ts:318-350` |
| CSS | OK by reading. The Settled badge keeps its own size next to the tile, and long names wrap instead of pushing the card wider. Not viewed in a browser (no dev server) | `apps/web/src/styles.css:497-509` |
| R3 | Not in this round. Old colors are still not checked in the data, but the phone only uses a color that passes `isHexColor` | `apps/mobile/src/ui/format.ts:48` |

Moving the form rules to `packages/shared/src/forms.ts` (exported as
`@nami/shared/forms`) keeps the web working through a one-line re-export
(`apps/web/src/lib/forms.ts`); typecheck and the web tests pass.

## Checked and OK

- **No other host.** The only network call is `fetch` in
  `src/sync/api.ts:62`, to the address the user entered, cut down to
  `http(s)://host[:port]` (`normalizeApiUrl`). NetInfo's internet check and
  Wi-Fi name lookup are off (`src/state/scheduler.ts:18`). No analytics,
  updates, Linking, WebView or remote images in the code or `package.json`.
  The Expo command line runs with telemetry off and offline mode on
  (`scripts/expo.mjs`).
- **Money.** Amounts are typed as text and parsed by the shared
  `parseMoney` into whole centavos; every save goes through the shared
  contract check; the SQLite columns are INTEGER with the same CHECKs as the
  server; totals come from the shared ledger functions. No float math on
  amounts.
- **Outbox.** Row and entry in one transaction; merging only into unsent
  entries; the delete shortcut only for a create that never left the phone;
  restore takes out an unsent delete. The frozen body is stored and
  `attempts` counted before the call, so a lost answer replays the same
  change (test E3).
- **Batching.** One entry per row, at most 100, stopping at a later entry of
  a row already in the batch; a loan's delete never overtakes its entries'
  deletes (tested).
- **Answers.** All applied in one transaction; an answer that does not
  cover every change applies nothing and retries.
- **Conflicts.** The phone shows the server's version, keeps its own in the
  issue, takes a refused create's children with it, refuses new links to a
  refused record, and "Discard" removes rows that never reached the server
  and puts back the others. No orphaned links found.
- **Pull.** Page and cursor in one transaction; pending fields kept; old
  revisions skipped; unknown tables skipped.
- **Resets.** `resync_required` downloads fresh on its own only when nothing
  unsynced is left; otherwise it waits for the user, and "Download fresh"
  lists what would be lost. `dataset_changed` waits even for the Sync
  button. Upload handles the default categories (tested).
- **Errors.** 401 stops and keeps the outbox; 403 makes a new device ID once;
  426 and `server_too_old` wait; back-off runs on the elapsed clock.
- **Per-user data.** One SQLite file per user, the user ID checked before it
  goes into the file name; dev user IDs come from the email (UUID v5), so a
  reset server gives the same file and the `dataset_changed` choice. The
  session token is kept in `expo-secure-store`. The ledger itself is plain
  SQLite in the app's private storage, which is fine for a practice app.
- **README, rest of the phone steps.** `HOST=0.0.0.0` makes the API refuse
  to start without `DEV_LOGIN_CODE`; `/health` tells the phone when the code
  is needed. The `adb reverse` commands are correct.
- **Security check, run 4.** Pinned versions, https registry, integrity
  hashes, no install scripts run, advisories explained. Nothing to add.

## Re-check (2026-12-23, after Judai's fixes)

**Verdict: OK.** M1, S1, S2, S3, S4 and N1 to N3 are fixed, each with a
test or a README step that covers it. I found nothing broken nearby. Four
new nits below; none of them blocks.

How I checked: read the changed files listed in the brief (code, tests,
README, docs 01, 03 and 04, root `package.json`). I did not read the
author's notes file, so this check is independent of it. Ran once each:
`npm run typecheck`: no errors. `npm test`: 26 files, 354 tests passed
(08:17). Same limits as before: no `.env*` file, no server, no bundle
check, no install, no git, no network.

| Finding | Result | Where |
|---|---|---|
| M1 | OK. Every edit sheet keeps the row it opened with (`useOpened`) and passes it as `base`, and so do the Archive buttons. Only fields that differ from the base and from the row now are sent, and `expect` holds the base values. So a field the user did not touch keeps what a sync pulled meanwhile, and a field both devices changed comes back as `edit_edit`. Merging into an unsent update keeps the older `expect`, which is right. Linked fields: when one of them changes, the others go out as the form shows them, expecting the base. They are all M fields, so a change from another device shows as `edit_edit`, never as a silent overwrite (checked against the server's row and cross-row rules). Callers without a base (`resolve.ts`, `deleteCategoryWithMove`) behave as before | `apps/mobile/src/repo/outbox.ts:31-36, 133-161`; `screens/common.tsx:17-19`; the sheets in `Transactions.tsx:68`, `Wallets.tsx:85`, `Categories.tsx:49`, `Loans.tsx:105, 170`, `Stashes.tsx:110, 166`; tests `test/review-stage3.test.ts:45-97`, `test/simulation.test.ts:47-106` |
| S1 | OK. `buildBatch` takes the queued create of a row that an entry links to into the batch ahead of that entry. It reads the links from the frozen body, from the row for a create, or from the entry's own fields for an unsent update. A create taken early is not taken twice, and the "stop at a later entry of a taken row" rule still holds. My A/B/T case now ends with A deleted and no sync issue, and the folded create goes up in the same sync | `apps/mobile/src/sync/push.ts:24-92`; tests `review-stage3.test.ts:100-139` |
| S2 | OK. Each sign-in is a `PhoneSession` with its own token. `stop()` clears the token and ends the engine. No request starts after that, an answer that arrives late is dropped before anything is written (a push replays later from its frozen body, a pull page is asked for again), and a stopped session cannot sign anyone out or start a download or upload. `startPhone` gives up if a sign-out came while the database was opening. Sign-out no longer saves the old session back | `apps/mobile/src/state/session.ts:23-53`; `sync/engine.ts:133-136, 154, 194, 243-262, 334, 343`; `state/AppContext.tsx:80-133, 186-190`; test `review-stage3.test.ts:141-178` |
| S3 | OK. The card lists every data field of the held change, marks the clashing ones "changed on both", and says that the second choice drops all of it, as the web does | `apps/mobile/src/screens/SyncIssues.tsx:50-53, 79-91` |
| S4 | OK. USB + `adb reverse` is route 1 (`npm run mobile:usb` passes `--localhost` through `scripts/expo.mjs`; API address `http://127.0.0.1:8787`; no `.env` change). Same Wi-Fi is route 2, for home Wi-Fi or your own hotspot only, with what it opens (8787, 8081, plain `http`) and the undo steps. docs/04 matches | `README.md:164-298, 360-368`; root `package.json` (`mobile:usb`); `docs/04-local-and-deploy.md:147-161` |
| N1 | OK. A new address must answer `/health` first. When signed in, changing it stops the session and asks for a new sign-in, so the token is never sent to the new address | `state/AppContext.tsx:191-204`; `screens/SignIn.tsx:62` |
| N2 | OK. "Upload this phone's data" asks first and says that open sync issues are closed and their held changes dropped | `screens/Settings.tsx:39-49, 79` |
| N3 | OK. The README says the command line sends nothing to Expo, and that what Expo Go itself contacts is outside Nami's code | `README.md:177-181` |

### New nits

- **RN1.** `apps/mobile/src/sync/push.ts:67`: in the recursion,
  `p.seq < e.seq` compares with the parent being visited, not with the
  entry that started the chain. A grandparent create queued between the
  entry and its parent's create is therefore not taken forward. Only a
  two-level chain could hit this (a loan entry moved to a new loan that uses
  a new wallet), and the screens cannot move an entry to another loan, so it
  cannot happen today. The worst case would be a deferral, not a loss.
  Dropping the seq test would fix it, because `seen` already covers rows
  handled earlier.
- **RN2.** `apps/mobile/src/screens/SyncIssues.tsx:52` leaves `deleted_at`
  out of the list. When the held changes end with a delete (an edit, then a
  delete, before the sync), the card does not say that this phone deleted
  the record, yet "Keep this phone's" deletes it (`sync/resolve.ts:37-39`).
  This is rare. One line such as "This phone also deleted it" when
  `c.mine.deleted_at` is set would cover it.
- **RN3.** `README.md:222-223` and `:281`: route 1 says to Cancel the
  firewall prompt. As far as I know, Windows saves a Cancel as a Block rule
  for Node.js on the network type in use (I could not check this here). If
  that rule is still there later, route 2's `/health` check fails and the
  README blames the network. A hint at `:281` ("or a Node.js Block rule left
  from route 1", with where to look) would cover it. Step 2 of "Afterwards"
  (`:294-296`) removes every Node.js entry; "the entries this test added"
  would spare rules the PC had before.
- **RN4.** `apps/mobile/src/state/session.ts:6` points to
  `test/session.test.ts`, which does not exist. The test is in
  `test/review-stage3.test.ts:141-178`.
