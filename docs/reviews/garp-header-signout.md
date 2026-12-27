# Garp's review: header wordmark and sign-out confirmation (2026-12-26, about 09:20)

Read-only review of the change the user approved at 09:10, which Judai
marked ready at 09:16. I judged it from the code: I worked out what the
user would see and click from the real markup, CSS and handlers.
`docs/progress.md` has no "REOPENED" line after 09:16.

**Verdict: OK.** No must-fix and no should-fix. There are two minor points
and one nit.

## Findings

### M1 (minor): a double click on "Sign out" opens the question and closes it at once

- **Where:** `apps/web/src/ui.tsx`, `SignOutDialog`:
  `onMouseDown={(e) => e.target === e.currentTarget && onCancel()}` on the
  backdrop.
- **What:**
  - The first click opens the dialog. React draws it before the next
    event.
  - The second click's mousedown then lands on the full-screen backdrop,
    because the trigger (header, menu or Settings) is not under the
    centred box. That counts as "a click beside it" and cancels.
  - So someone who double-clicks out of habit sees the box flash and
    vanish.
- **Safe:** the user stays signed in. It just looks broken.
- **Fix, one of:**
  - close only on a full click on the backdrop (mousedown and click both
    on it);
  - ignore backdrop presses in the first ~300 ms after it opens.

### M2 (minor): on Android, the phone's "Sign out" is not red

- **Where:**
  - `README.md` "Header and sign-out", step 7 ("with Cancel and a red Sign
    out");
  - the comment in `apps/mobile/src/ui/signout.ts:1-3`;
  - the test name in `apps/mobile/test/signout-phone.test.ts:23`.
- **What:** React Native's `Alert` button `style: 'destructive'` is used
  only on iOS. On Android, which is how NAMI runs as an APK, the system
  box shows Cancel and Sign out in the same plain colour.
- **Not affected:** the behaviour is fine. Only the wording promises red.
- **Fix:** say "Cancel and Sign out (red on iPhone)", or just "Cancel and
  Sign out". The approved item kept the system Alert, so no custom phone
  dialog is needed.

### N1 (nit): Escape in the question can also close a form sheet behind it

- **Where:** `ui.tsx`.
  - The dialog listens for Escape on `window` and calls `preventDefault`,
    but not `stopImmediatePropagation`.
  - `Sheet` also closes on any Escape on `window` (`ui.tsx:73`).
- **When it happens:** a sheet is open, the user tabs out of it (sheets
  do not trap focus) to the header's "Sign out" and opens the question.
  Escape then closes the question and also the sheet, with its unsaved
  input.
- **How likely:** only by keyboard, and unlikely.
- **Fix:** call `e.stopImmediatePropagation()` in the dialog's Escape
  branch. Because the dialog's listener is added after the sheet's, it
  would need the capture phase.

## Checked and OK

### Is the dialog on top of everything, and does the backdrop catch clicks?

- **On top:** `.confirm-backdrop` is `position: fixed; inset: 0` with
  z-index 40. It is rendered at the shell's top level, outside `main`, and
  no ancestor makes its own stacking layer. It sits above:
  - the sticky header (5) and the tabs (4);
  - sheets (20), the menu backdrop (30) and the drawer (31);
  - the flash bar, which is not positioned.
- **Clicks:** the backdrop covers the whole screen, so nothing underneath
  takes a click.
- **The box:** `.sheet.confirm` is centred on every width, at most 400 px
  wide, in the sheet's look. It follows the theme through `--panel`.
- **Screen readers:** `role="alertdialog"`, `aria-modal`, and labelled and
  described by its title and line (`useId`).

### Can Sign out happen without confirming?

- **Every trigger only asks.** All three triggers call `askSignOut`:
  - the header (`App.tsx:225`);
  - the menu (`askSignOutFromMenu`, which closes the menu first);
  - Settings (`Settings.tsx:43`).
- **Only one path signs out.** The real sign-out (`onSignOut` in `App`)
  runs only through `signOutStep(..., 'confirm')`, which only the dialog's
  red button sends.
- **Nothing else signs out.** There is no other "Sign out" button: the PIN
  offer has none. The automatic sign-out when a session ends or the
  database changes is not a user action, so it does not ask, which is
  right.
- **Enter:** focus starts on Cancel, so Enter cancels.
- **Holding Enter on the header button:** the box opens with focus on
  Cancel, the repeat presses Cancel, and focus goes back to the trigger.
  It can repeat this, but it never signs out.
- **Double click on a trigger:** it cancels (M1); it never signs out.
- **Double click on the red button:** signs out, which is intended.
- **The phone:** the menu item and Settings both go through `askSignOut`
  (`Alert`), and no other phone sign-out path remains.

### Does focus come back after Cancel and Escape?

- **The trigger is remembered:** the header button and the Settings button
  pass themselves in. For the menu, the header's menu button is used (the
  drawer closes first).
- **Cancel, Escape and outside clicks** all go through `signOutStep` to
  `idle`. Focus then returns with a 0 ms timeout, after the dialog is gone.
- **Opening from the menu:** the drawer has no focus-return code of its
  own. The dialog's mount effect focuses Cancel after the drawer unmounts,
  so nothing fights over focus.
- **Tab is trapped:**
  - `trapIndex` wraps both ways over the enabled buttons;
  - after a click on the box's text (focus on the page), Tab goes back in.

### Does the wordmark fit the header at phone width, in both themes?

- **Web, the header link:** `.brand .wordmark` is 1.45rem (about 23 px
  high) in a 56 px header. The plain wordmark is about 75 px wide.
- **No crowding.** The old brand was a 26 px logo plus "NAMI" at 1.2rem
  bold (about 88 px), so the header is no more crowded than before.
- **Nothing else moves:**
  - the hamburger, sync badge and spacing are unchanged;
  - `.brand > .logo` no longer applies, which is harmless;
  - it is still the link to Home, named "NAMI" by the image's label;
  - the link gets the focus ring;
  - it is not focusable itself, not expandable, and has no hover motion.
- **Dark theme:** `Logo` holds both pictures, and the CSS shows
  `nami-dark.png` in the dark theme.
- **The phone menu:** `Brand` (24 pt, accent colour) is the full,
  still wordmark, about 75 pt wide, in a drawer up to 320 pt wide. It
  is read as "NAMI", with no tap and no animation. `Logo` picks the dark
  picture in the dark theme.

### Is the sign-in piece unchanged?

- `web/src/logo.tsx` (08:03) and `Auth.tsx` (08:41) were not touched in
  this round.
- The expandable rules and `z-index: 2` on `.auth-logo` are as in my
  logo-fix re-check.
- The new `.brand .wordmark` rule only matches inside `.brand`, which the
  sign-in page does not use.

### The tests

- **The pure logic is tested for real:** `signOutStep` (only "confirm"
  while asking signs out) and `trapIndex`.
- **The rest checks source lines:** the wiring, the roles, z-index 40
  being the highest, and that `window.confirm` is not used. That is the
  same limit as before.

## Only a real browser or phone can confirm

- **The double-click flash (M1)** and how it feels.
- **Initial focus on Cancel**, and focus returning after Escape in each
  browser.
- **How the wordmark looks** in the header at phone width with the real
  font, in both themes.
- **On the phone:**
  - that the `Alert` shows above the open menu (a `Modal`);
  - Android's button order and colour;
  - that the back button cancels.

## Checks

- `npm run typecheck`: exit 0.
- `npm test`: 52 files, 648 tests passed, at 09:19.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.** `code-review` was not run, because it needs git.

## Re-check (2026-12-26, about 09:35)

**Verdict: OK.** M1, M2 and N1 are fixed. There are no new findings, only
two small notes.

### M1: the double click

- **The rule:** the backdrop now closes the box only through
  `backdropCloses` (`lib/signout.ts:28-30`). It needs two things:
  - the press both started and ended on the backdrop (so `onMouseDown`
    only records where it started);
  - at least `BACKDROP_GRACE_MS` (300 ms) have passed since the box first
    drew (`openedAt`, set once in a ref).
- **A double click** on any Sign out: the second click comes within
  300 ms, so the box stays open.
- **A deliberate click beside the box** after 300 ms still closes it.
- **Dragging** out of the box (or into it) no longer closes it.
- **The grace never blocks a real close or a real confirm:**
  - It only applies to clicks on the backdrop.
  - Cancel, Escape and the red Sign out are not affected.
  - Nobody reads the box and clicks beside it in under 300 ms.
- **Note 1:**
  - A slower double click (300 to 500 ms apart, within Windows' default
    double-click time) still closes the box. That is acceptable.
  - The grace does not cover the box's own buttons. So a double click
    whose second click landed on the red Sign out would confirm.
  - In the current layout no trigger lies under it, so this is not a
    finding: the header button is top right, the menu item is in the
    drawer's left column, and Settings' button is in the first card on
    the left.

### N1: Escape

- The dialog adds its keydown listener **once** (`[]`), on `window` **in
  the capture phase**. The newest handler is read from a ref.
- On Escape it calls `preventDefault` and `stopImmediatePropagation`, so a
  sheet's or the menu's normal listeners never see that Escape.
- **The listener is removed** on unmount, with the same function and the
  same `true` flag, so later Escapes reach the sheets again. That is also
  safe with React's double effects in development.

### Focus after a page change, and the fallback

- **On Cancel, Escape or a click beside the box,** focus goes, after the
  box is gone, to the first of these that is still in the page and drawn
  (`isShown`: connected, with client rects):
  - the button that asked;
  - else the menu button.

  That covers a trigger hidden by a narrower window.
- **A page change** (only possible with the browser's Back or Forward,
  since the backdrop blocks clicks) closes the box: `setAsking(false)` in
  the route effect.
- **Note 2:**
  - That path sends focus nowhere in particular, so it ends up on the
    page.
  - That is the usual result of a page change, so it is acceptable.
  - The route value only changes with the address, so the effect does not
    close the box on other redraws.

### The PIN-aware line

- **With a working PIN** (`has_pin && !pin_locked`): "You'll need your
  password or PIN to sign in again."
- **Otherwise:** "You'll need your password to sign in again."
- **Why the condition is right:** a locked PIN cannot sign in until a
  password sign-in.
- **It stays current:** the session's user is updated by `onUser` when the
  PIN changes.
- **Tiny nit:** README step 2 quotes only the PIN version.

### M2: the wording

- `apps/mobile/src/ui/signout.ts:1-5`, README step 7 ("red on an iPhone;
  Android shows its usual buttons") and the test name now say that only
  iOS shows it in red.
- The behaviour is unchanged: still `style: 'destructive'`.

### Checks (re-check)

- I relied on Wilms's 09:28 run (typecheck passes; 52 files / 651 tests).
  This brief did not ask me to run them again.
- **Tests:**
  - The new pure tests for `backdropCloses` cover the double-click case,
    the drag-out case and the grace limits.
  - The Escape capture, its removal and the page-change close are checked
    by source line.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server or build.
- **No code changed.**
