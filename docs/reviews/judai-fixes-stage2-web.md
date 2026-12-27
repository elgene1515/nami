# Nami stage 2: fixes for Garp's web review

Reply by Judai to `docs/reviews/garp-stage2-web.md`, 2026-12-22. One line
per finding: fixed or deferred, where, and the test that fails without the
fix. Unless named otherwise, the tests are in
`apps/web/test/review-web.test.ts`. Paths are under `apps/web/src/` unless
they start with `packages/`.

Result after the fixes (and the user's three requests of the same day,
see the end): type-check clean; `npm test` 21 files, 296 tests pass;
`npm run web:build` works. No new packages.

## Must-fix

**M1. Fixed.** The loan delete now lives in `lib/loanDelete.ts:23`
(`deleteLoan`), and `screens/Loans.tsx` only calls it.
- Before deleting anything it reads the loan and its entries again. If the
  loan's money or meaning fields changed, or the list of entries is not the
  one the page showed, it stops and nothing is sent.
- Then it deletes the entries (in parts of 100), then the loan.
- If the loan step fails in any way (conflict, `has_children`, refused, no
  answer, network error), `undo()` (`lib/loanDelete.ts:80`) brings back every
  entry it deleted, and the message says so: "...The entries already deleted
  were brought back. Nothing was deleted." If one cannot be brought back, the
  message says that instead.
- The page reloads its lists after the attempt, so no stale entry list stays.
- Tests: "the loan delete fails after the entries were deleted: the entries
  are brought back", "has_children on the loan: entries brought back, and the
  message says why", "stops before deleting anything when the loan or its
  entries changed since the page loaded", "a network error on the loan step
  brings the entries back too", and against the real in-process API "an entry
  added on another device after the page loaded: nothing is deleted". This
  also covers T1: the tests call the same function the screen uses.

**M2. Fixed (fail closed).** `lib/save.ts:61`: a save counts as saved only
when every change was answered and every answer is `applied` or
`unchanged` (`wentThrough`, `lib/save.ts:22`). Any other answer, an unknown
status or reason, or a missing answer, ends at `lib/save.ts:96-101` as a
failure that names the answer: "The server answered "...", so this was not
saved as you meant." `has_children` is now a known conflict reason with its
own choices (`lib/conflicts.ts`: "Archive it instead" / "Keep it").
- Tests: "an unknown conflict reason or status" and "has_children is handled
  as a conflict with its own choices" (T2).

## Should-fix

| # | Answer | Where | Test |
|---|---|---|---|
| S1 base row frozen | Fixed | `screens/Loans.tsx:196` and `screens/Stashes.tsx:188`: the sheet keeps the row it was opened with (`useState(openedWith)`), so a second Save after a refresh still compares against what the user edited, and a change from another device becomes a conflict | No test: a component test needs a DOM test setup, which is a new dev package (T4, the user's call). Both sheets use the same two-line pattern; Garp can check it by reading |
| S2 same mutation after an unclear failure | Fixed | `lib/retry.ts:26` (`RetryGuard`) used by `useSaver` in `context.ts:78`. After a network error or timeout, the next Save of the same form sends the very same mutations (same IDs), so the server's idempotency log answers "replayed" instead of making a second row. If the form changed meanwhile, Save is refused with a message to reload first | "S2: after an unclear failure, Save sends the same mutations again" |
| S3 request timeout | Fixed | `api/client.ts:50` and `:74`: every request has an `AbortController` and a 25-second limit, then fails with code `timeout` (an unclear failure for S2). A hung API no longer locks the form | "S3: a request that never answers ends with a timeout" |
| S4 other tabs; no session | Fixed | `api/session.ts:26` (`followSession`) and the `storage` listener in `App.tsx:56`: a sign-out in another tab signs this tab out ("Your sign-in ended in another tab."), a sign-in as someone else switches. `api/client.ts:179` (`noSession`) now also calls `onSignedOut`, so the app goes back to the sign-in page | "S4: sign-in changes in another tab" (followSession) and "a call without a session sends the app back to the sign-in page" (T3) |

## Nits

| # | Answer | Where | Test |
|---|---|---|---|
| N1 detail screens keyed by ID | Fixed | `App.tsx:264` and `:266` (`key={route.id}`) | None (needs a DOM setup, T4) |
| N2 color from data in a style | Fixed at both ends | Contract: `packages/shared/src/entities.ts:47` (`zColor`: `#rrggbb` or null, for wallets and categories). Display: `screens/Wallets.tsx:43` uses the color only if it is `#rrggbb` (`lib/format.ts`, `isHexColor`) | "N2: a color is #rrggbb only". Three older tests that used named colors ("red") now use `#rrggbb` |
| N3 totals blank the page | Fixed | `lib/format.ts:46` (`safeSum`: null when a sum leaves the safe range), shown as "Too large" by `Money`; Wallets and Transactions totals use it. `ui.tsx:135` (`ErrorBoundary`) around the screen in `App.tsx:259`, reset on every route change, so one broken screen shows a message instead of a blank page | "N3: totals that would pass the safe range give null" |
| N4 rejection hides conflicts | Fixed | `lib/save.ts`: a rejection now ends with "N changes need your review in Sync issues." when the same save filed conflicts | "N4: a rejection also mentions conflicts filed in the same save" |
| N5 Keep mine without a server row | Fixed | `lib/conflicts.ts:178`: fails with a message and keeps the issue | "N5: "Keep mine" without a stored server row fails and keeps the issue" |

## Tests section

| # | Answer |
|---|---|
| T1 | Done with M1: the tests call `deleteLoan`, the same function the screen calls. |
| T2 | Done with M2 (unknown answer, `has_children`, a rejection after a conflict). The earlier `save.test.ts` cases stay. |
| T3 | Done with S4 (no-session path and `followSession`). |
| T4 | Partly. The logic Garp named moved into testable functions (`lib/loanDelete.ts`, `lib/retry.ts`, `followSession`, `safeSum`). S1, N1 and the hooks still have no component test: that needs a DOM test package, which is a new dev dependency and the user's call. |
| T5 | Done: "T5: "12,50" is not a valid amount in a form". |

## Self-review follow-ups (fix round, code-review skill)

Fixed:
- Sign-in page: if the health check never answered, the code field could
  stay hidden. Now a 401 from dev sign-in shows the code field
  (`App.tsx:146`).
- The `has_children` message no longer says "added on another device"
  (the same answer also comes when the device simply did not delete the
  children first). New text: "Not deleted: it still has 1 loan entry.
  Delete or move them first, or archive it." (`apps/api/src/sync/push.ts`).
- The sign-in code is trimmed (`apps/api/src/app.ts`).
- "0,500" is refused (`packages/shared/src/money.ts`), test case added to N6.
- `isSafeText` uses a plain loop instead of a regex lookbehind, which older
  Safari and iOS WebViews cannot parse (`packages/shared/src/text.ts`).

Deferred:
- Device registration race (stage 1 N1, including the `FOR UPDATE` in
  `registerDevice`): same reason as before, only on hosted PostgreSQL.
- A limit on wrong sign-in codes: dev sign-in only, on a trusted network;
  real sign-in (Supabase) replaces it before anything is public.

## Self-review of these web fixes and the three requests (code-review skill)

All checked against the code, all fixed:

| Finding | Fix | Test |
|---|---|---|
| Loan delete: if the entry deletes failed on the connection (or an earlier part of 100 went through first), the undo knew of no deleted entry and said "Nothing was deleted" while entries stayed deleted | `lib/loanDelete.ts` (`undo`): asks the server which entries are now deleted and brings back exactly those; if it cannot ask, says so and tells the user to check | "entry deletes applied but their answer lost: the server is asked, and the entries come back" |
| Loan delete: a connection failure on the loan step brought the entries back even if the loan was already deleted | `lib/loanDelete.ts`: re-reads the loans first; loan gone = deleted, nothing brought back. (The server would also have brought the loan back with its entries, rule 8, so no orphans either way) | "the loan delete applied but its answer lost: reported as deleted, nothing brought back" |
| A 502 or 504 from a proxy cleared the retry guard, so the next Save could make a second row | `lib/retry.ts` (`isUnclear`): any 5xx counts as unclear; sending the same mutations again is always safe | "a 502 or 504 from a proxy is unclear too (the API may have saved)" |
| The Loans screen total still used a plain sum | `screens/Loans.tsx:48` uses `safeSum` ("Too large") | `safeSum` is tested (N3); the screen line itself needs a DOM test (T4) |
| Category delete ignored a rename or kind change made elsewhere since the sheet opened | `lib/categoryDelete.ts`: compares the name and kind with what the page showed and stops, as the loan delete does | "a category renamed on another device since the page showed it: nothing is moved or deleted" |
| Category delete accepted a target archived meanwhile | `lib/categoryDelete.ts`: the target must be live, same kind, not archived | "an archived target is refused before anything moves" |
| Category delete: a connection failure part way showed only the raw error | `lib/categoryDelete.ts`: says the category was not deleted and how many transactions were already moved | "a connection failure part way says the category was not deleted and how many moved" |
| "You signed out in another tab" also showed after an automatic sign-out | `App.tsx`: "Your sign-in ended in another tab." | None (wording) |
| The browser bar stayed teal on a dark start until the app loaded | `index.html`: the no-flash script also sets `theme-color` | Checked in the built page |
| Two doc comments sat on the wrong function | `api/client.ts` (`push`, `noSession`), `lib/format.ts` (`progress`) | None (comments) |

Also from my own read: the header has a fixed height so the sticky tabs sit
exactly under it, and on phones under 520 px wide the email is hidden so the
theme picker and Sign out always fit.

## The user's requests of 2026-12-22 (same round)

- **Delete categories.** `lib/categoryDelete.ts` and `screens/Categories.tsx`.
  Rule chosen: a category that is in use is never deleted with its
  transactions left behind. Delete first shows how many transactions use it
  and asks where to move them: another category of the same kind, or "No
  category". The moves are normal updates through `/sync/push`, then the
  category is deleted. If another device adds a transaction meanwhile, the
  server's rule 9 (`has_children`) refuses the delete and the message says
  so; if the category was renamed elsewhere since the page showed it,
  nothing is moved or deleted. Default categories can be deleted too (the
  server only creates them with the user, so they never come back). Archive stays as the gentler
  choice. Tests: `apps/web/test/themes-categories.test.ts`.
- **Design.** `styles.css` rewritten around color tokens: cards and stat
  tiles, a sticky header and tabs, clearer rows, green income and red
  expense, dashed empty states, visible focus rings, bottom sheets on phones
  and centered dialogs on wide screens. No new packages.
- **Themes.** `theme.tsx` (Light, Dark, System default; saved per browser
  under `nami.theme`; follows the system live; follows other tabs) and a
  small script in `index.html` that sets the theme before the page draws,
  so there is no flash. The picker is in the header and on the sign-in page.
  Tests: "themes" in `apps/web/test/themes-categories.test.ts`.
