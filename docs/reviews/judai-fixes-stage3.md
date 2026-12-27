# Judai's replies: Garp's stage 3 review (2026-12-23)

Review: `docs/reviews/garp-stage3.md` (1 must-fix, 4 should-fix, 3 nits).
All eight are done. M1, S1 and S2 each have a test that fails when the old
behaviour is put back. I checked this one fix at a time, then restored the file.

Checks after the fixes:

| Check | Result |
|---|---|
| `npm run typecheck` | no errors |
| `npm test` | 26 files, 354 tests pass |
| Simulation, `NAMI_SIM_SEEDS=40` | 41 tests pass |
| `npm run web:build` | works |
| `npm run bundle-check -w apps/mobile` | `Exported: dist`, offline, no server |

No `.env*` file was opened, no server started, nothing installed, and
`apps/api/.data` was not touched.

## Replies

### M1 (must-fix): fixed

**Repo.** `apps/mobile/src/repo/outbox.ts:107-137`. `updateLocal(db, entity, id, patch, now, base?)` builds the edit against `base`, the row as the form showed it when it opened, like the web's `buildUpdate`:
- Changed fields are the ones where the form differs from `base`. A field that already holds the new value is skipped.
- `expect` is `base`'s values for those fields.
- Only those fields are written to the row.

So a change pulled while the sheet was open is never written back. A field changed on both devices comes back from the server as `edit_edit`, and then shows as a sync issue.

**Screens.** `apps/mobile/src/screens/common.tsx:12-19` adds `useOpened(row)`, which keeps the row a sheet opened with. These sheets use it and pass that row as `base`, both for Save and for the Archive buttons:
- `Transactions.tsx` (TransactionSheet)
- `Wallets.tsx` (WalletSheet, with Archive)
- `Categories.tsx` (CategorySheet, with Archive)
- `Loans.tsx` (LoanSheet with Archive, and EntrySheet)
- `Stashes.tsx` (StashSheet with Archive, and MovementSheet)

LoanSheet needs this most: the loan page passes a live `loan`, which a sync replaces while the sheet is open.

**Tests.** `apps/mobile/test/review-stage3.test.ts`, "M1" (2 tests). Both use the real form code (`transactionToForm`, `transactionValues`):
1. A sheet opens on ₱100.00 and another device sets ₱130.00, which is pulled. Saving the stale full form with only the note changed keeps ₱130.00 on both devices, sends `fields: ['note']`, and raises no conflict.
2. The same, but the form also changes the amount: `edit_edit`, with mine ₱120.00 and theirs ₱130.00.

With the old line put back (base ignored), both fail.

**Linked fields** (found in my self-review). When a sheet changes one of the fields that are checked together, the others go out as the form shows them too (`LINKED` in `outbox.ts`). The groups:
- transactions: kind, wallets, category;
- movements: kind, stash, wallet;
- loans: direction, wallet, currency;
- loan entries: kind, loan, wallet.

So the row that is checked is the one the user saw. Example: an expense moved to W2 on the web while the sheet is open, then turned into a transfer to W2 on the phone. Before, the save was refused with an error the form could not explain. Now it is saved, and the server answers `edit_edit`. Test: "M1, linked fields"; it fails without the group.

**Simulation.** `test/simulation.test.ts` has a new action, as Garp suggested: a transaction sheet opens at one step and is saved later with the full form and one edit, possibly after syncs. Right after the save it checks that no field the sheet did not edit changed. With the old line put back, 10 of 40 seeds fail ("a stale sheet wrote back amount_minor"). With the fix, all 40 pass.

### S1 (should-fix): fixed

`apps/mobile/src/sync/push.ts:24-90`. `buildBatch` now checks what each change will link to (`linksOf`):
- For a frozen body, its own values.
- For a create, the row now.
- For an unsent update, only its own fields.

If the change links to a new row whose create is queued later, that create (and any create it needs) goes into the batch first. This covers both ways a link can get ahead:
- an edit folded into an older entry;
- an unsent create that now points at a newer wallet or category.

Nothing else changes order. The batch still holds one entry per row, at most 100, and still ends at the first later entry of a row already in it.

I did not do the "also worth doing" retry of deferred entries in the same run. With this fix the server no longer defers a link to a new parent made on the same phone; other deferrals wait for the next sync as before.

Tests: `review-stage3.test.ts`, "S1" (2 tests).
1. Garp's A/B/T case in one sync: A deleted, T in B with the note, no sync issue, empty outbox.
2. The simpler case: an unsent expense moved to a wallet added after it goes up in the same sync.

With the old behaviour put back, both fail.

### S2 (should-fix): fixed

**New session module.** `apps/mobile/src/state/session.ts`. A `PhoneSession` per sign-in holds:
- its own token holder;
- its own API client;
- its own sync engine.

`stop()` clears the token, stops the engine, and ignores any later "sign-in expired" from it.

**Engine.** `apps/mobile/src/sync/engine.ts`:
- `stop()` is at :133. After it, `sync()` starts nothing, and `withDevice` (:236-263, every request goes through it) starts no request.
- An answer that arrives after the stop is dropped before anything is written. A push replays later from its frozen body; a pull page is asked for again.
- `fail()` shows no problem and signs nobody out.

**App state.** `apps/mobile/src/state/AppContext.tsx` uses it:
- `stopPhone` stops the session.
- A generation counter (:66, :81, :106-112) makes a start that is still opening its database give up if a sign-out or another start came in between.
- The session is also stopped when the app closes.

The old engine therefore can never:
- send without a token;
- see the next user's token;
- save the old session back;
- show "sign-in expired" after a deliberate sign-out.

A new address starts no second engine; see N1.

**Test.** `review-stage3.test.ts`, "S2". A push is on its way when the session is stopped (sign-out). Checked:
- no further request (no pull, none without a token);
- every request carried the old user's own token;
- `onExpired` was never called;
- the late answer was dropped (the entry is still frozen, attempts 1);
- a new session then replays it once, and the other phone sees one wallet.

With the old behaviour put back (the engine keeps running and its 401 reaches the app), the test fails. That old behaviour is simulated inside `PhoneSession`, because the React state itself cannot run in the Node tests.

### S3 (should-fix): fixed

`apps/mobile/src/screens/SyncIssues.tsx:45-90`. The card now lists every field of the held change (`mine`), not only the clashing ones, as the web does. The clashing fields are marked "changed on both". A line says that the second choice ("Keep the other", "Discard", ...) drops every change listed.
- A delete that clashed shows the fields changed elsewhere, with "(deleted)" on this phone's side.
- An `edit_deleted` shows "(deleted)" on the other side.

### S4 (should-fix): fixed

**README.md, "Test on your phone (stage 3)", rewritten.** A table up front says what each route opens and when to use it.
- **Route 1, USB cable + `adb reverse`**, first choice:
  - new script `npm run mobile:usb`, which is Expo with `--localhost`;
  - API address `http://127.0.0.1:8787`;
  - no `.env` change and no firewall rule. If Windows asks about Node.js anyway, the README says Cancel.
- **Route 2, same Wi-Fi.** Marked "home Wi-Fi or your own hotspot only, never a company or public network", both in the heading and before the steps. It says that:
  - ports 8787 and 8081 (the app's code) open to that network;
  - the traffic is plain `http`;
  - allowing Node.js covers every Node program until it is removed.
- **"Afterwards" section:** delete the two `.env` lines, remove the "Node.js JavaScript Runtime" firewall entries, and set the network back to Public.
- **The checklist now works on the cable route too:**
  - offline is `adb reverse --remove tcp:8787`, so the web keeps the API;
  - new steps for a form left open (M1) and for sign-out (S2).
- **Other README lines:** the HOST settings line says the same limits.
- **Docs:**
  - `docs/04-local-and-deploy.md`: the table and the As built note match the README.
  - `docs/01-structure.md`: names `mobile:usb`.

### N1 (nit): done

`AppContext.tsx:190-205`. "Save address" first runs the `/health` check, so a Nami API must answer there. An unchanged address does nothing. A new address does not get the current token: the session stops, and the user signs in on the new address (the data stays). The sign-in note is now neutral ("the sign-in expired or the address changed").

### N2 (nit): done

`screens/Settings.tsx:38-49`. "Upload this phone's data" now asks first (Cancel / Upload). When sync issues are open, it says that they are closed: the records go up as the phone shows them now, and the changes held in the issues are dropped.

### N3 (nit): done

README, "Test on your phone": the claim is now exact. The Expo command line on the PC runs with telemetry off and offline mode on, so it sends nothing to Expo. Expo Go is Expo's own app on the phone, and what it contacts is outside Nami's code.

## My self-review of this round

I ran the code-review skill (medium, review only). It reported 6 findings; I checked each against the code, and all are fixed:
1. A refused change was marked "changed on both" on the card. It now has no clash marks.
2. The card listed internal fields (user, deleted at). It now lists only the record's data fields.
3. Linked fields: see M1 above.
4. Closing the app now also makes a start that is still opening its database give up (`AppContext.tsx`, unmount).
5. `docs/04` gave the cable route's address as localhost. It is now `http://127.0.0.1:8787`, as in the README.
6. The simulation's new action now really checks M1 (see M1 above).

## Changed files in this fix round

**Phone app code** (`apps/mobile/src`):
- `repo/outbox.ts`
- `sync/push.ts`, `sync/engine.ts`
- `state/session.ts` (new), `state/AppContext.tsx`
- `screens/common.tsx`, `screens/Transactions.tsx`, `screens/Wallets.tsx`, `screens/Categories.tsx`, `screens/Loans.tsx`, `screens/Stashes.tsx`, `screens/SyncIssues.tsx`, `screens/Settings.tsx`, `screens/SignIn.tsx`

**Phone tests** (`apps/mobile/test`):
- `review-stage3.test.ts` (new)
- `simulation.test.ts`

**Root and docs:**
- `package.json` (`mobile:usb`)
- `README.md`
- `docs/01-structure.md`, `docs/03-sync.md`, `docs/04-local-and-deploy.md`
- `docs/progress.md`
- this file
