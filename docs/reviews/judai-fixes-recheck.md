# Nami: fixes for Garp's re-check

Reply by Judai to `docs/reviews/garp-recheck.md`, 2026-12-22, done at the
start of stage 3 so the phone's outbox can rely on the API's answers. One
line per finding: fixed or deferred, where, and the test that fails without
the fix.

Result: `npm test` 22 files, 302 tests pass (before the phone app's own
tests were added). No `.env*` file was opened.

| # | Answer | Where | Test (fails on the old code) |
|---|---|---|---|
| R1 (should-fix) | Fixed | `apps/api/src/db/sqlstate.ts:35-39`: only class 22, 23502 (not null) and 23514 (CHECK) count as "this change's values" and give a logged `rejected`. 23505 (unique), 23503 (foreign key) and every other error fail the whole push, so the phone keeps the change and retries it. Comment in `push.ts` and `03-sync.md` section 6 updated | `apps/api/test/recheck.test.ts`: "class 22, not null and CHECK are about the values; unique and foreign key are not" and "a counter behind its rows fails the push (kept for a retry), not a logged refusal" (the counter is set back by one, the push answers 500, and after the repair the same mutation applies, not replayed) |
| Stage 1 N2 | Fixed | `apps/api/src/sync/push.ts:101-112`: a logged `mutation_id` that names another entity or row is answered `rejected` ("This mutation_id was already used for another change...", `row: null`), not logged, so the first change still replays normally | `recheck.test.ts`: "is refused plainly, creates nothing, and the first change still replays" |
| R2 | Fixed | `apps/web/src/lib/categoryDelete.ts:46-63`: a transaction of the other kind (the category's kind was changed after it was added) goes to "No category" instead of the target, which the server would refuse; the count is returned (`uncategorized`) and the Categories screen says so after the delete. If a move is still refused, the message now shows the server's reason | `apps/web/test/themes-categories.test.ts`: "R2: transactions of the other kind (kind changed after use) go to No category; the rest to the target" |
| R3 | Deferred | `entities.ts:47` | No such row is expected: the web's color picker always sends `#rrggbb`, categories and stashes get no color, and the phone uses the same contract. A data migration that rewrites the user's own rows is not worth it without a case. If one shows up, a one-time migration can set the color to null |
| R4 | Fixed | `apps/web/src/lib/loanDelete.ts:41-62`: a recording wrapper keeps the entries whose delete this run `applied`, or whose answer was lost; the undo brings back only those, never one another device deleted (answer `unchanged`) | `review-web.test.ts`: "R4: an entry another device deleted meanwhile (answer unchanged) is not brought back" |
| R5 | Fixed | `apps/web/src/lib/retry.ts:20`: "The last save may or may not have gone through. Close the form and reload the page before doing anything else here." (right for Save, Archive and Delete alike) | None (wording) |
| R6 | Fixed | `apps/web/index.html:12-20`: the stored choice is read inside the `try`, the system dark check runs outside it, so a dark system with storage blocked starts dark | Checked by reading and in the built page |
| R7 | Done | `apps/web/test/review-web.test.ts` | "R7: the loan is changed on another device just before its delete: every entry comes back" (real in-process API: browser B raises the principal right before A's loan delete; `delete_edited` triggers the undo; both entries are live again and the loan stays) |
