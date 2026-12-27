# Garp's review: history by day (2026-12-26)

The user's request, approved at 09:42: each day of the transaction history
folds, the Transactions tab shows the latest entries, and "View all" opens
a page with every transaction. I review it in parts, as each one is ready.
I judge from the code and tests, not from Judai's notes.

## Part 1: the shared logic (about 10:42)

Files:

- `packages/shared/src/history.ts` (new) and its export in `index.ts`;
- the test `packages/shared/test/history.test.ts`.

**Verdict: OK.** No must-fix and no should-fix. There are two nits, plus
three things to verify in parts 2 and 3.

### The day key: timezone-safe

- **The key** is the entry's own calendar date (`occurred_on`). That is
  the date field the ledger, the limits and the History list already use.
  No timestamp is parsed, so no time zone or clock change can move an entry
  to another day.
- **Only "today" comes from the clock:** `todayLocal`, the device's local
  date, as everywhere else.
- **Date arithmetic is done on calendar dates, not clock times:**
  `addDays` and the weekday both work through `Date.UTC`, so midnight and
  daylight-saving changes cannot shift them.
- **The tests cover:** the month, year and leap-day edges, and New Year's
  Day giving "Yesterday" for Dec 31.

### Labels and the year rule

- "Today", "Yesterday", else "Thu, Dec 24".
- ", 2025" is added only when the entry's year is not this year's. "Today"
  and "Yesterday" are checked before the year, so on Jan 1, Dec 31 is
  still "Yesterday".
- **Weekdays checked by hand:** 2026-12-24 is a Thursday and 2025-12-31 a
  Wednesday. So the brief's example "Wed, Dec 24" was only an example; the
  code is right.

### The day net

- **The rule:** income +amount, expense -amount, transfer 0, and every
  cost -cost.
- **Without a wallet filter,** that equals the sum of the balance changes
  over all wallets (`ledger.ts` `payingDelta`):
  - income: amount - cost;
  - expense: -(amount + cost);
  - transfer: -(amount + cost) for the wallet it leaves, +amount for the
    one it reaches, so -cost in all.

  It also matches `monthNet` (income - expenses - costs).
- **The wallet rule:** with a wallet picked, only costs that wallet paid
  count, the same as `historyTotals` (`apps/web/src/lib/paging.ts`). So
  the day nets add up to the History totals (In - Out - Costs).
- **Approved as designed:** with a wallet picked, a transfer into or out of
  that wallet still counts 0. So the day net is a flow figure, not that
  wallet's balance change. Part 2 should not label it as a balance.
- **Overflow:** no single entry can overflow, because the database checks
  amount + cost against the safe limit. A day total too large to show
  exactly becomes `null`, not a wrong number.

### A day split by a page, and the "continued" mark

- **Whole-day numbers:** `dayGroups(all, shown)` takes the header's count
  and net from all of that day's entries in `all`. So a day cut by the
  latest-20 limit, or by a page, shows its true totals.
- **The count text:** `dayCountText` says "3 of 5 transactions" for the
  part shown.
- **The mark:** `continued` is true when the first entry shown for a day
  is not that day's first entry among all matches.
- **The test** checks both pages, and that every row appears exactly once.

### The 3-open default, DayFolds and the latest-20 cut

- **The open days:** `recentDays` gives the first 3 distinct dates among
  the matches, newest first, so the open days follow the current filter.
- **DayFolds:**
  - It keeps the user's choice per day, for as long as the app runs, and
    toggles from the state shown.
  - It calls listeners and raises `version` on each change, as React's
    `useSyncExternalStore` needs.
  - It is shared by the tab and the All page, keyed by date.
- **The cut:** `HISTORY_LATEST` is 20 and `DAYS_OPEN_BY_DEFAULT` is 3.

### Would the tests fail on wrong logic?

**Yes**, for:

- the date arithmetic and the labels;
- a wrong net (costs, transfers, the wallet rule);
- whole-day count and net across pages, and the "continued" mark;
- the open days;
- DayFolds toggling and its listeners.

The latest-20 test only slices in the test itself. No shared function
decides "View all only when more than 20", so that rule must be tested in
parts 2 and 3.

### Nits

- **N1:** `history.ts:89-93`. `byDay` stores a `first` index that is
  never used. It can go.
- **N2:** `history.ts:109`. `continued` compares objects
  (`day.rows[0] !== t`). If a screen ever passes rows in `shown` that are
  copies, not the same objects as in `all` (for example from a second
  fetch), every group would show "continued". Comparing an id (or index)
  would be sturdier. For now, parts 2 and 3 must pass slices of the same
  array.

### To verify in parts 2 and 3

1. `shown` is a slice of the same `all` array (N2).
2. "View all transactions (N)" appears only when N > 20, and is tested
   there.
3. "Today" is recomputed if a screen stays open past midnight, or the
   labels stay a day behind until the next redraw. That is minor, but
   worth a look.

### Checks (part 1)

- `npm run typecheck`: exit 0.
- `npx vitest run packages/shared`: 13 files, 207 tests passed, at 10:41.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**

## Part 1 re-check (about 10:47)

**OK.** Both nits are fixed:

- **N1:** the unused index is gone.
- **N2:** `continued` now compares ids (`DayEntry` has `id`). The test
  uses copied rows.
- **New:** `showsViewAll(total)` is `total > 20`, and it is tested at 0,
  20 and 21.

## Part 2: the web (about 10:47)

Files:

- `lib/historyFilters.ts`, `lib/route.ts`, `lib/menu.ts`;
- `screens/Transactions.tsx`, `App.tsx`, `styles.css`;
- the test `history-web.test.ts`.

**Verdict:** one should-fix (S1) and one minor (M1). Everything else
works as the user would expect.

### S1 (should fix): the browser's Back loses the filters set on the tab

- **Where:**
  - `apps/web/src/screens/Transactions.tsx:95-104` (`useHistory` keeps
    the filters in component state, read from the address once);
  - `:386-389` (the "View all" link);
  - `App.tsx:261` and the existing `TransactionsScreen
    key={route.params.toString()}`.
- **What the user would see:**
  1. On `#/transactions`, choose "Year", type "gcash" in search, click
     "View all transactions (N)".
  2. The All page opens with Year and "gcash". Good.
  3. Press the browser's **Back**: the address is `#/transactions` again,
     because the tab never wrote its filters into the address.
  4. The tab mounts afresh, back on **this month with no search**. The
     choice is lost.
- **What does work:** "← Back to Transactions" brings the filters back,
  because it links to `transactionsHref(h.filters)`.
- **The test does not cover this.** The test at
  `history-web.test.ts:35-43` says "(or the browser Back) returns to the
  tab", but it only checks that hash links exist.
- **Fix, one of:**
  - in the "View all" link's click, first
    `history.replaceState(null, '', transactionsHref(h.filters))`, so the
    tab's own history entry holds its filters;
  - or keep the tab's last filters in a module value (like `dayFolds`),
    used when the tab opens with no filters in the address.

  Writing the address on every filter change would remount the tab, and
  the search box would lose focus, because of the `key`.
- **Same on the All page:** filters changed there are not in the address
  either. So Back and then Forward, or a reload, brings back only the
  filters that "View all" carried. That is minor.

### M1 (minor): after Prev or Next, the page stays scrolled at the bottom

- **Where:** `Transactions.tsx:438-448`.
- **What:** the pager sits under the list. After "Next", the new page's
  rows replace the old ones above, and focus stays on the pager. So the
  user sees the bottom of page 2 and has to scroll up.
- **Fix:** scroll the list's top into view, or move focus to the first
  day header after a page change.

### Checked and OK

- **The day headers toggle and are never covered.**
  - Each header is a real `<button>` inside an `h3`, with `aria-expanded`
    and `aria-controls` pointing at its list (unique `day-<date>` ids).
  - The click calls `dayFolds.toggle`. The list re-draws through
    `useSyncExternalStore`.
  - At least 44 px tall, in plain flow with no z-index or overlay.
  - The base `button` style has a transparent border and no background,
    so it reads as a header row with a hover tint.
- **A folded day really hides.**
  - `ul.rows[hidden] { display: none }` (`styles.css:1877`, weight 0-2-1)
    beats both `ul.rows` rules (403 and 410, weight 0-1-1), and it comes
    later in the file.
  - No other rule sets `display` on `ul.rows`, also not in any media
    query.
  - Hidden rows leave the tab order.
- **"View all (N)" appears only when N > 20** (`showsViewAll`).
  - It carries wallet, type, date mode and dates, and search into
    `#/transactions/all?...` (`filtersToParams`), and the All page starts
    from them.
  - Old links with only `?wallet=` (Home, Wallets) still work, and keep
    this month.
- **Back to the tab:** "Back to Transactions" brings back the filters as
  the All page has them. For the browser's Back, see S1.
- **Pages of 50 cover every match once.**
  - `pageOf` slices the one `found` list (every match after the search)
    into consecutive pages.
  - `dayGroups(h.found, paged.rows)` keeps whole-day counts and nets, and
    marks "(continued)" by id.
  - The page returns to 1 when the filters or the search change.
- **The charts and totals still cover all matches.**
  - The totals use `historyTotals(found)`, which includes the cost rule
    for the picked wallet.
  - The charts use the summary API, unchanged.
  - The tab only cuts the list (`found.slice(0, 20)`).
- **"Today" and "Yesterday" refresh** (`useToday`): a timer just after
  local midnight, plus a check on window focus and when the page becomes
  visible again. The effect sets a new timer after each change.
- **The day net is not called a balance.** It is a signed amount. Its
  title says "The day's net: income minus spending and costs (a transfer
  counts only its cost)", and the code comment says it is a flow figure,
  also with a wallet picked.
- **The tab stays marked** in the menu and tabs on the All page:
  `match: ['transactions', 'transactionsAll']`.
- **The keyboard flow is sensible.**
  - All page: "Back to Transactions", the filters, the totals, then each
    day header and the rows of open days, then the pager (its "Page x of
    y" is announced politely).
  - Tab: the same, then "View all".
  - Enter or Space toggles a header, and focus stays on it.

### Only a real browser can confirm

- How the day headers look (the font size inherited from `h3.day`).
- The S1 flow as described.
- The midnight refresh on a page left open overnight.

### Checks (part 2)

- `npm run typecheck`: exit 0.
- `npx vitest run packages/shared apps/web`: 28 files, 370 tests passed,
  at 10:46.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**

## Part 3: the phone (about 10:50)

Files:

- `apps/mobile/src/screens/Transactions.tsx`, `src/state/nav.tsx`,
  `App.tsx`;
- the new shared `loadMore`;
- the test `history-phone.test.ts`.

**Verdict:** one should-fix (S2) and one minor (M2). Everything else
works as the user would expect.

### S2 (should fix): coming back from All transactions resets Activity's dates and search

- **Where:**
  - `apps/mobile/App.tsx:80-97` (`screenFor` draws the top of the stack
    instead of the tab, so Activity unmounts while All transactions is
    open);
  - `Transactions.tsx:333-340` (Activity starts every time from this
    month and an empty search).
- **What the user would see:**
  1. In Activity, pick "Year" and search "gcash", then tap "View all
     transactions (N)".
  2. The All screen opens with Year and "gcash". Good.
  3. Tap **Back**, or Android's back button. Activity is drawn afresh:
     **this month, no search**, and the scroll is back at the top.
- **What survives:**
  - the day folds (`dayFolds` is a module value);
  - the Charts and History folds (saved).
- **The tests do not cover this.** `history-phone.test.ts:34-43` only
  checks that Back pops the stack.
- **Fix, one of:**
  - keep Activity's period and search in a module value (like
    `dayFolds`), read as its start and updated when they change;
  - or keep the tab drawn underneath (hidden) while a stack screen is on
    top.

  The first is the smaller change. The web's S1 can share the idea.

### M2 (minor): a screen reader does not hear the day's net

- **Where:** `Transactions.tsx:282-285`.
- **What:** the header's `accessibilityLabel` is "Today, 3 transactions".
  It replaces the inner texts, so the net amount shown on the right is
  never read out.
- **Fix:** add it, for example "Today, 3 transactions, net minus 1,250
  pesos". Or leave the label out and let the texts be read.

### Checked and OK

- **The day headers:**
  - A `Pressable` with `accessibilityRole="button"` and
    `accessibilityState={{ expanded }}`.
  - At least 48 pt tall (`DAY_HEAD_MIN_HEIGHT`), in plain flow.
  - A tap toggles `dayFolds`, and the list re-draws through
    `useSyncExternalStore`.
- **Folded days really hide:** their rows are not drawn at all.
- **"View all transactions (N)":** only when N > 20 (`showsViewAll`). It
  pushes `allTransactions` with Activity's period and search, which the
  All screen starts from. The phone has no wallet or type filter, so
  nothing else needs to go over.
- **Back:** the "Back" button and Android's back button both pop the stack
  (`nav.back`, `BackHandler`). For the filters, see S2.
- **Load as you scroll reaches every match, with no repeats.**
  - The list is `a.found.slice(0, shown)` of the one sorted list of all
    matches.
  - Each step is `loadMore(n, total, 50)`, never past the total.
  - At the end, the guard `shown < total` stops it.
  - If two scroll events come before a redraw, at most one extra step
    runs (100 instead of 50), still capped. It never repeats rows or goes
    past the end.
  - "Show more" is there in case the scroll event never fires.
  - A new period or search starts again at 50.
- **The refresh leaks no timers.** `useToday` sets one timeout for just
  after local midnight and an `AppState` listener for "active". Both are
  removed in the cleanup, and the effect starts again only when the date
  changes. The timer cannot fire while the app is in the background; the
  "active" refresh covers that.
- **The day net** is a signed `Money` amount. The code calls it a flow
  figure, it is never labelled as a wallet balance, and "Too large" shows
  when it cannot be summed exactly.
- **The totals** (in, out, costs) and the charts still use every match.
  Activity only cuts its list to the latest 20.

### Only a real phone can confirm

- The S2 flow as described.
- How the 48 pt headers feel.
- Load-as-you-scroll smoothness.
- That `AppState` "active" refreshes "Today" after the phone sleeps past
  midnight.

### Checks (part 3)

- `npm run typecheck`: exit 0.
- `npx vitest run packages/shared apps/mobile/test/history-phone.test.ts
  apps/web/test/history-web.test.ts`: 15 files, 230 tests passed, at 10:49.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**

## Re-check (fixes) (about 11:03)

**Verdict: OK.** S1, S2, M1 and M2 are fixed. There are no new findings,
only two notes for the user and one nit.

### S1 (web): traced step by step

1. **On the tab, the filters change.** On every change, the screen saves
   them for this browser session under "user + the address the tab opened
   at" (`rememberFilters`, an effect). Only `sessionStorage` is written,
   not the address, so typing in search never remounts the tab (point 5).
2. **"View all":** `leaving()` saves the filters under both the tab's
   filtered address and the All address. Then it writes the tab's address
   with `replaceState`, which fires no `hashchange` and so remounts
   nothing. The link then opens `#/transactions/all?...` as a new entry.
3. **The All page** opens from what was saved for its address, which is
   the same as the address it names.
4. **The browser's Back:** the tab's history entry now is
   `#/transactions?mode=…&q=…`. The tab opens from what was saved there,
   so it has **the same filters and search**.
5. **Forward, or a reload of the All page:** the filters changed there
   were saved under its address, so they come back (`sessionStorage`
   survives a reload).
6. **"Back to Transactions"** does the same in the other direction.
7. **Filters saved earlier never win over newer ones:** `leaving` saves
   under both addresses, which covers the case in the code-review test.
8. **Also fixed:** a wallet the list does not know (deleted, or an old
   address) falls back to all wallets once the wallets load.

### S2 (phone): traced step by step

- **What changed:** Activity starts from `rememberedActivity(userId)`
  (`state/activityMemory.ts`, in memory, per user). An effect keeps it up
  to date with the period and search.
- **The round trip:** "View all" pushes the All screen, and Activity
  unmounts with its choice saved. Back or Android's back pops the stack,
  and Activity is drawn again with the same dates and search. The day
  folds and section folds survive as before.
- **Note 1:** changes made on the phone's All screen do not go back to
  Activity, unlike the web's "Back to Transactions". Acceptable, but the
  two apps differ there.

### M1 and M2

- **M1 (web):** after Prev or Next, an effect on the page number scrolls
  the list's top into view. It then focuses the first day header
  (`preventScroll`, so it does not jump again). It runs only after a
  pager click (`moved`), not on a new filter.
- **M2 (phone):** the header's spoken label is now "label, count, net
  -₱1,250.00" (or "too large to show").

### Nothing carries over between users

- **Web:** the session filter keys and the day-fold keys both start with
  the user's id.
- **Phone:** the Activity memory and the day-fold keys are per user.
- **So:** if one user signs out and another signs in on the same browser
  or phone, the new user starts from the defaults. A new app start or a
  closed browser tab clears all of it.

### The day-net colour is never the only signal

- On the phone, the net is now green or red by sign. Negative amounts
  also carry the minus sign (`peso`), and zero is "₱0.00" in the text
  colour.
- The spoken label holds the signed amount.
- The web already shows "+" or "-" (`<Money sign>`).
- **Nit:** a positive net on the phone has no "+" (the web has one). It
  is not needed, but it would make the two apps match.

### Do the tests walk the flows?

- **Mostly, yes.**
  - `history-web.test.ts:51-145` builds a stand-in browser history (add
    an entry, replace, Back, Forward, reload). It runs the real store
    helpers through View all, then Back, and Forward, reload, Back to
    Transactions, and the "older filters" case.
  - The screen's own glue (`leaving`, `keepInAddress` only there, the
    start from saved filters) is pinned by source lines.
- **The limit:** the stand-in copies `leaving` rather than calling it,
  because it is not exported. A change to the screen's logic that kept the
  checked lines would slip through. Accepted as the house style.
- **Phone:** `history-phone.test.ts:36-52` checks the per-user memory and
  that the screen starts from it and keeps it up to date.

### Note 2 for the user

**Opening Transactions from the menu now brings back the last filters and
search** used at that address in this browser session, instead of this
month with no search. This is the effect of remembering per address. It is
visible (the search box shows the text), and it clears when the browser
tab closes. If the user prefers a clean tab from the menu, only Back and
Forward should restore filters.

### Checks (re-check)

- `npm run typecheck`: exit 0.
- `npx vitest run packages/shared apps/web/test/history-web.test.ts
  apps/mobile/test/history-phone.test.ts`: 15 files, 238 tests passed, at
  11:02.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.** I did not look at `scripts/sample-transactions.mjs`,
  as asked.

## Final re-check (about 11:28)

**Verdict: OK.** Option A is built as the user chose, and the round-3
changes are sound. There is one minor point (M3).

### Option A, traced through `startFilters` (`lib/historyFilters.ts:141-151`)

- **The menu or tab link** (`#/transactions`, no filter in the address) is
  a new history entry, with no state. So the start is the session's last
  filters for this user (`lastFilters` in sessionStorage), else this month.
- **A new session, or another user, starts fresh.**
  - sessionStorage is empty in a new browser tab.
  - The key is `nami.history-filters.<userId>`.
  - `filtersInEntry` ignores an entry saved for another user id.
- **Back, Forward and reload keep each page's own filters.**
  - On each change, the screen writes the filters into **that history
    entry's state**: `replaceState(entryWithFilters(...), '',
    location.href)`, the same address.
  - Coming back to the entry, the start uses that state first. A reload
    keeps `history.state` too.
  - "View all" and "Back to Transactions" also write the left page's
    address, only on a plain left click (`plainClick`). A Ctrl-click that
    opens a new tab leaves this page alone.
- **A link that names a filter opens with what it names**
  (`namesFilters`), for example Wallets' `?wallet=<id>` on this month.
  Wallet ids that are not UUIDs are dropped.
- **Typing never remounts the tab.** Each change replaces only the state,
  at the same address, so `hashchange` doesn't fire, the route's snapshot
  stays the same, and the screen's `key` does not change.
- **The tests pin A.**
  - The stand-in browser (`history-web.test.ts:60-108`) now has entries
    with state, links that add stateless entries, Back and Forward, a
    session store, sign-in as another user, and the real `startFilters`,
    `entryWithFilters` and `rememberLast`.
  - The A tests (138-198) cover:
    - the menu link bringing back the session's last filters, also those
      set on All;
    - a new session and another user starting fresh;
    - a link that names a wallet;
    - another user's entry being ignored;
    - the plain-click rule.
  - The screens' glue is pinned by source lines (199-211).

### The round-3 changes

- **Wallet-filtered lists wait for the wallet list** (`walletReady`), so
  a stale wallet id never shows an empty list first.
  - A wallet the list doesn't have then falls back to all wallets.
  - If the wallet list fails to load, the page shows that error.
- **The All page's page number** resets on a new choice. It uses the
  trimmed search, so typing a space does not jump to page 1.
- **The phone remembers only what the user changed.** The first run is
  skipped, so an untouched Activity keeps following "this month" as the
  calendar moves on. (In development, React's double effects could save
  the start once. That is harmless and development-only.)
- **The phone's load-more guard resets** on every new choice, so a new
  search always loads again.

### M3 (minor): one history write is not guarded against browser rate limits

- **Where:** `apps/web/src/screens/Transactions.tsx:168`.
- **What:** every filter change, which means every keystroke in search,
  calls `history.replaceState`.
  - Chrome and Edge ignore calls past their limit, with only a warning.
  - **Firefox and Safari throw** past their limits (about 200 per 10 s in
    Firefox, and about 100 per 10 or 30 s in Safari). Here that would
    happen inside an effect, so the page would fall back to its error
    box.
- **How likely:** low on this PC's Chrome or Edge. It is possible on an
  iPhone or with Firefox when typing a lot quickly.
- **Fix:** wrap that call in `try { … } catch {}`. The session store
  still keeps the filters for the menu link. Writing on a short delay
  would also cut the calls.

### Checks (final re-check)

- `npm run typecheck`: exit 0.
- `npx vitest run packages/shared apps/web/test/history-web.test.ts
  apps/mobile/test/history-phone.test.ts apps/api/test/sample-script.test.ts`:
  16 files, 256 tests passed, at 11:26.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**

## Last minors (about 11:34)

**M3 is fixed.**

- **The writes are delayed and guarded:** the entry's filters are written
  300 ms after the last change (`debounced`), through `safeReplaceState`,
  and both swallow a refusal. So a browser's write limit can never show
  the error box.
- **Option A is unchanged:** the session's last filters are still saved
  at once. Back, Forward and reload still use the entry's filters.
  "View all" and "Back to Transactions" flush first, then rewrite the
  address.
- **Reload and leaving:** a reload flushes on `beforeunload`, and leaving
  the page cancels the waiting write.
- **Nit (a tiny race):** with the browser's own Back or Forward, the
  current entry changes before the `hashchange` that unmounts the page.
  A 300 ms write that fires in that gap of a few milliseconds would write
  into the new entry. A fix: note `location.href` when the write is
  queued, and skip it if the address has changed.

Checks: `npm run typecheck` exit 0; the web history and sample-script
tests passed (2 files, 39 tests, at 11:33). No `.env*` file, `.data` or
`dev-outbox`; no code changed.
