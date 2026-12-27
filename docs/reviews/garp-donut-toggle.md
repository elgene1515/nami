# Garp review: "Where your money is", switch parts off (2026-12-26, 14:15)

Read-only review of Judai's change (approved by the user 13:42), web and
phone. I judged it from the code, not from the progress notes.

**What was reviewed.** The code as it stood at 14:07 (progress.md 13:49 to
14:07). I read every listed file in full before Judai started on the net
worth addition (approved 14:09).

**What was not reviewed.** These files changed again at 14:11 to 14:12:
- `donut.ts`
- both `charts.tsx`
- both `Home.tsx`
- `styles.css`
- the tests, a little later

That is the net worth work in progress, and none of it is reviewed here. It
gets its own re-check. Both findings below still apply to the 14:15 files
(checked by search).

## Verdict

**OK, no must-fix or should-fix.** There are three minors, all optional.

## Findings

### N1 (minor, phone, optional): keepOnly can forget switches while the phone database refills

`apps/mobile/src/screens/Home.tsx:69-74`:
- On the web, "while loading" is safe. `view` is null until `useLoad` has
  data for the current month, so `keepOnly` never sees an empty legend
  (`apps/web/src/screens/Home.tsx:66-72`).
- On the phone there is no loading step: Home reads the phone's own
  database every time it re-draws.
- There is one narrow window: the user's "Download fresh" choice
  (`engine.downloadFresh`), which empties the data, emits in `reset()`,
  then pulls page by page.
- If the user opens Home while the pages are still arriving, Home reads a
  half-filled database. `keepOnly` then drops the switches of parts not
  pulled yet (for example "Lent out" before the loans arrive).
- The effect is harmless: those parts show again, never the other way
  round. The case is also rare.
- An optional fix: in Home's `useEffect`, call `keepOnly` only while sync
  is not running (`!app.status?.running`), and add that to the effect's
  dependencies.

### N2 (minor, both, check by eye): the centre's top line may cut the user's own example

The centre's top line is clamped to 2 lines, 104 px wide:
- web: `.donut-center .center-top` in `apps/web/src/styles.css`
  (`max-width: 104px`, `line-clamp: 2`);
- phone: `apps/mobile/src/ui/charts.tsx:88`, `numberOfLines={2}`,
  `maxWidth: 104`.

The user's example gives "Without Lent out (owed to you)", which needs
about 16 + 13 characters at 12 to 12.8 px. Whether that stays on 2 lines
depends on the font. If "Without Lent out" does not fit on one line, the
centre shows "Without Lent / out (owed to..." instead. I can't measure this
without a browser or phone.

The full text is still in the struck-through legend item and in the spoken
line, so nothing is lost. Still, the user should look at it once. If it
cuts, a shorter centre wording for that one part is the user's choice.

### N3 (minor, tests): much of the screen behaviour is checked as source text

- **Real behaviour tests:**
  - `packages/shared/test/donut.test.ts`: sums, centre texts, arcs, fold,
    keepOnly, per-user memory.
  - The web states, drawn to HTML: slices, `aria-pressed`, (hidden),
    centre, Show all, status empty on a reload.
- **Source-text checks:**
  - web: the click wiring, the announce and clear logic of the status
    line, the keepOnly effect, focus after Show all
    (`apps/web/test/donut-web.test.ts:100-136`);
  - phone: the whole phone file (`apps/mobile/test/donut-phone.test.ts`).

Source-text checks break when the code is rearranged, as they did at
14:13. They could also pass with wrong behaviour. The project has no DOM
or React Native test environment, so this matches earlier stages and is
acceptable.

A cheap improvement: move the two decisions into pure shared helpers, then
test them for real:
- when to clear the status line;
- when keepOnly may run (loaded, not syncing).

## Checked and OK

- **Nothing covers the buttons or slices.**
  - The centre overlay is `position: absolute; inset: 0` inside `.donut`
    (`position: relative`), with `pointer-events: none`. The phone uses
    `pointerEvents="none"` on `absoluteFill`.
  - The legend sits beside the donut in `.legend-box`. No position,
    z-index or negative margin applies to it or to `button.legend-toggle`.
- **A hidden part really leaves the donut.**
  - `values` holds 0 for it, and `donutArcs` draws `''` for 0. Web and
    phone skip empty paths.
  - All hidden draws the grey ring only.
  - One part left draws a full ring.
- **Shares and slice sizes use the shown total.**
  - `share` is `percent(minor, shown)`.
  - The arcs' sum is the sum of `values`, which leaves hidden parts out.
  - Tests: 56/33/11 and the arcs equal a donut of only the shown parts.
- **Other works as one switch.** Key `other` from `fold`. A switch for a
  part folded into Other is ignored. The legend is folded on the real
  amounts, so switching never reorders it or changes colours (each item
  keeps its `slot`).
- **Stale keys** are ignored by `donutView` and dropped by `keepOnly`
  once Home has data. `keepOnly` notifies only when it drops something,
  so there is no re-draw loop. Wallet keys are `wallet:<uuid>`, so
  splitting the joined keys on spaces is safe.
- **Exact sums only.**
  - `shown_minor` and `full_minor` use `exactSum`, which refuses past the
    safe range.
  - Floats appear only in the percent text and the arc geometry.
  - Tests: 0.10 + 0.20 = 0.30, and the sums near `MAX_SAFE_INTEGER`.
- **Hero and line stay real.**
  - Web and phone heroes read `a` / `data.alloc`: `net_minor`,
    `assets_minor`, `debts_minor`.
  - The "Free in wallets · In stashes · Lent out" line reads
    `available_minor`, `stashed_minor` and `lent_minor`.
  - The donut figures go only into `ToggleDonut`, and the Allocation is
    not mutated (tested).
- **Memory.**
  - It is per user and in memory only: one `HiddenParts` per app, read
    through `useSyncExternalStore`, with the same set returned until it
    changes.
  - Nothing is stored or sent (no storage, API or database in the memory
    files or handlers).
- **ToggleDonut replacing Donut changed no other chart.**
  - `Donut` is gone from all source and tests. Home was its only user.
  - The other screens import `BarList`, `SegmentBar`, `Meter`,
    `FlowColumns`, `LimitBar` and `Icon`, which are unchanged in use.
  - The new CSS is scoped (`.toggles`, `.legend-box`, `.legend-toggle`,
    `.center-top`, `.show-all`). `ul.legend li`, used by `SegmentBar`'s
    Legend, is untouched.
- **Accessibility, web.**
  - Native `<button>` with `aria-pressed` (pressed = shown): keyboard
    Enter and Space work.
  - The focus ring comes from `button:focus-visible`, and no card clips
    it.
  - `min-height: 44px` on the legend buttons and Show all (two classes
    beat `button.link`).
  - Hidden is not colour alone: struck through, greyed, a hollow swatch
    and "(hidden)" for screen readers.
  - Show all moves focus to the first legend button.
  - The `role=status` line is always present. It speaks only after a
    switch or Show all, and empties when the centre changes on a reload.
- **Accessibility, phone.**
  - Rows are `accessibilityRole="switch"` with `checked`, 44 pt
    (`toggleRow`), and labels with "(hidden)" plus hints.
  - The new centre is announced, queued.
  - Show all sends focus to the first row. The Show all `Button` is 46 pt.
- **Docs.** The README section (steps 1 to 10) and `docs/home-guide.md`
  7.21 match the 14:07 behaviour.

## Net worth with parts off (note only, not reviewed)

The 14:07 design made this easy:
- `donutView` already had the exact shown total (`shown_minor`).
- The Allocation has the real `debts_minor`.
- So the sum is one exact subtraction in `donut.ts`: `exactSum([shown,
  -debts])`, never floats. It needs no change to the hero's real figures.

Two things made it harder:
- **Source-text tests.** Some tests pinned the exact Home source:
  - `donutView(` appears 3 times;
  - no `shown_minor` / `full_minor` in Home;
  - the exact `donutView(a.parts, hidden)` line.

  These had to change with the addition.
- **The wording.** "Without ..." texts must stay the same in the centre,
  the hero line and the spoken line. Building them once in `donut.ts`
  covers that.

I'll check how Judai handled both in the re-check.

## Checks

- **Code reading** of the 14:07 files in full: the shared, web, phone and
  test files listed in the brief, plus:
  - `analytics.ts` (`fold`, `exactSum`, `percent`, `allocation`);
  - `design.ts` (`donutArcs`);
  - `useLoad`, `useData`;
  - the phone sync engine's pull and reset;
  - `App.tsx` (only the open tab is mounted).
- **Test run at 14:13**, the three donut test files: 64 tests, 62 passed,
  2 failed. Both failures are new tests of the net worth addition. They
  match against Home source that Judai was still writing, so the run
  reflects his in-progress files, not the reviewed 14:07 state. I ran no
  typecheck or full suite on the moving files.
- **Judai's own 14:10 run** of the 14:07 state: typecheck exit 0, 59 files
  / 762 tests. This is reported, not verified by me.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**

## Re-check (top figures) (about 14:43)

Read-only. This covers the round Judai marked ready at 14:38:
- the 14:09 addition withdrawn;
- the top figures following the switches (approved by the user 14:18);
- my N1, N2 and N3;
- his own code-review fix in the phone sync engine.

The files were read at 14:39 to 14:42, and none changed while I read them
(last changes 14:22 to 14:35). Judai's next task (narrow screens) had not
touched them by 14:43.

### Verdict

**OK.** N1, N2 and N3 are fixed. The new top figures behave as approved.
The sync change cannot affect normal sync. There are three minors, all
optional; none is a must-fix or should-fix.

### What the user sees

- **The 14:09 sum and line are gone.**
  - No card sum (`net-sum`, `netSum`) and no hero line (`hero-without`,
    `netLine`, `netNote`) are left in the web, phone or shared source, the
    CSS, the README or the guide.
  - The tests check that they are absent.
  - `net_shown_minor` stays in `DonutView` only for the spoken line.
- **The top figures follow the switches.** `heroFigures` in
  `packages/shared/src/donut.ts:171-192` does this:
  - **Nothing off** (`view.without === null`, which includes no data yet):
    - Net worth, Have and Owe are the Allocation's own figures, with
      `HERO_LABEL`.
    - This is tested with `toEqual`, and the web markup is tested to match
      the old hero plus only screen-reader parts. Those parts are
      `role="group"`, `tabIndex=-1` and an empty `role=status` line. None
      of them shows on screen.
  - **A part off:**
    - Have is the shown total, and Net worth is `exactSum([shown,
      -debts])`.
    - Owe stays the real `debts_minor`.
    - The label reads "Net worth · without Lent out" or "· without N
      parts".
  - **Everything off:** Have is ₱0.00, and Net worth is minus what you
    owe.
  - **Always real:** this month's in, out and costs, and the "Free in
    wallets · In stashes · Lent out" line. They read the Allocation and the
    month.
- **The marker is clear.**
  - The label changes its words ("Net worth · without ..."), is bold, and
    Show all appears in the hero.
  - So the shown figure is never labelled as the plain net worth, and
    colour is not the signal. On the phone it is the same: bold label,
    Show all at the bottom of the top card.
- **Both Show all buttons stay in step.**
  - Both call `hiddenParts.showAll(user)`: one memory, read by both
    through `useSyncExternalStore`.
  - The hero's appears exactly when the card's does. `filtered` is
    `without !== null`, which means `hiddenCount > 0`.
  - After the hero's Show all, the card's status line falls silent:
    `statusLine` returns '' once the centre changes. Only the hero's line
    speaks, and the reverse holds too. A screen reader never hears both.
- **Negative nets.**
  - Web: `Money` prints `-₱...` and adds `neg`. In the hero, `.hero
    .money.neg` keeps the accent's text colour, so the minus sign is the
    signal.
  - Phone: `peso` prints `-₱...`.
  - Tested (-₱400.00, minus what you owe).
- **The hero's Show all.**
  - Web: a native `<button>`, so it is reachable with Tab. It sits in the
    hero's grid with nothing positioned over it, and the hero hides no
    overflow.
  - `.hero button.link.hero-show-all` is 44 px, in the accent's text
    colour, with its own focus ring. Its specificity beats `button.link`
    and the base ring.
  - After the click, focus moves to the hero, whose ring sits inside it
    (`outline-offset: -6px`), and the real figures are read out.
  - Phone: `Pressable`, button role, `minHeight: 44` plus `hitSlop`. Focus
    goes to the net worth, then the real figures are said (queued).

### N1, N2 and N3: fixed

- **N1:** phone `Home.tsx:75-78`. `keepOnly` runs only when:
  - the data is loaded;
  - no sync is running (`status.running`);
  - a full pull has finished (`status.lastOkAt`).

  The effect re-runs when that changes. `canForgetSwitches` is tested for
  each case. A phone that has never finished a sync tidies nothing until
  it does. That is harmless (Show all is there) and is written in
  `donut.ts` and README step 11.
- **N2:** `shortLabel` gives "Without Lent out" in the centre and the
  marker. The legend and the spoken line keep "Lent out (owed to you)".
  Wallet names stay as the user typed them, with the 2-line clamp still in
  place.
- **N3:** `statusLine` and `canForgetSwitches` are plain shared functions
  with real tests. The hero is drawn to HTML in the web test.

### The sync change (`apps/mobile/src/sync/engine.ts:316-321`): normal sync is not affected

The new line is `this.emit({ lastOkAt: null })`, right after the automatic
`downloadFresh(...)`. These points show it is safe:
- **It runs only in that branch.** The pull must answer 409
  `resync_required`, `resetDone` must still be false (so it runs at most
  once per sync), and the outbox must be empty with no open sync issue.
  A normal sync, or any other error, never reaches it.
- **A late answer can't reach it.** After `stop()` (sign-out),
  `withDevice` turns every answer or error into `Stopped`, so the branch
  is not entered.
- **The status now matches the database.** `downloadFresh` already clears
  `last_sync_ok_at` in the database (`reset.ts:38`); the status now says
  the same at once.
  - On success, the final emit sets `lastOkAt` again from the database.
  - On failure, it stays null, exactly like the manual "Download fresh"
    (`reset()` emits `lastOkAt: null`).
- **The emit changes no state.** It only reads counts (outbox, conflicts)
  and calls the two listeners:
  - AppContext: the status and the version, so the screens read again.
  - The scheduler: it re-arms the same retry timer, as every push batch's
    `emit()` already does mid-sync.
- **Tests.** The new test in `sync.test.ts:416-436` checks it: a 409, then
  an offline page, leaves the status and the database at `lastOkAt` null
  with problem offline. The older 409 tests still pass.
- **The simulation** (40 seeds, 42 tests) passed, so normal sync is
  unchanged. It never reaches a 409, which matches the reading above.

### Minors (optional)

- **R1 (minor, the user's choice):** Have changes too while a part is off,
  but only the label above Net worth carries the marker. Someone reading
  "Have ₱900.00" alone could take it for the real total. This is the
  approved design. If the user wants, "Have (shown)" while filtered would
  close the gap.
- **R2 (minor, information):** the screens now show the emptied phone data
  during an automatic re-download. After the 409 re-download, the new emit
  makes the open screen read the database at once. It shows empty lists
  ("No money in wallets yet") until the pull ends. Before, the old numbers
  stayed on screen until the end.
  - The manual "Download fresh" already behaves this way.
  - The case is rare (the server lost the phone's place, with nothing
    unsynced), and nothing is lost.
  - Home forgets no switch meanwhile (a sync is running).
- **R3 (nit, web):** `HomeHero.tsx:41` gives the hero `role="group"` with
  `aria-label={hero.label}`, and the same words are the visible label
  inside it. Some screen readers read it twice when entering.
  `aria-labelledby` pointing at the label span would say it once.

### Checks (re-check)

- `npm run typecheck`: exit 0 (14:41).
- The donut tests (shared, web, phone) and the phone sync tests: 4 files,
  101 tests passed (14:41). In-memory SQLite and a fake API only.
- Simulation, `NAMI_SIM_SEEDS=40`: 42 tests passed (14:42). In-memory only.
- **README steps 1 to 11 and `docs/home-guide.md` 7.21 match the code**:
  - the top follows the switches;
  - the marker, and both Show all buttons;
  - Owe, the month and the line stay real;
  - nothing is forgotten while a sync brings data in.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**
