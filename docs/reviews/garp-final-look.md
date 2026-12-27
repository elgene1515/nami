# Garp's review of the "final look" polish (2026-12-26, about 08:25)

Read-only review of items 1 to 7. Items 1 to 5 were approved at 07:46 and
items 6 and 7 at 07:54. I judged them from the code and the tests, not from
Judai's notes.

I found the changed files by their modified times (since 07:40). They match
Judai's three groups:

- no file in `apps/api` changed;
- in `packages/shared`, only `account.ts` changed;
- no migration changed.

So the server, sync and data are untouched. I re-read the final versions of
the three files reopened after 08:05: `SignIn.tsx`, `ui/logo.tsx` and
`account.ts`.

**Verdict: OK.** No must-fix and no should-fix. There are three minor
points below.

## Findings

### M1 (minor): "Try again" on the web sign-in gives no sign that it ran

- **Where:** `apps/web/src/screens/Auth.tsx:87-99, 127-134`.
- **What:**
  - "Try again" raises `tries`, and the check runs again.
  - `health` stays `'down'` while the check runs, so nothing on the page
    changes.
  - If the server is still down, the same line simply stays. The user
    cannot tell whether anything happened.
- **Fix:** while a check runs, set `'checking'` (or disable the button and
  say "Checking…").

### M2 (minor): phone text links are announced as "link"; the web's as "button"

- **Where:** `apps/mobile/src/ui/kit.tsx:231` (`TextLink`,
  `accessibilityRole="link"`).
- **What:**
  - Every use is an action ("Send a new code", "Create an account", "Back
    to sign in").
  - The web rightly keeps them as `<button className="link">`, so a screen
    reader says "button" there.
  - On the phone, TalkBack says "link".
- **Fix:** use `accessibilityRole="button"`. The look stays the same.

### M3 (minor, tests): most UI checks match source text

- **Where:** for example `apps/mobile/test/final-look-phone.test.ts:41-57`
  and `apps/web/test/final-look-web.test.ts:26-48`.
- **What the tests do well:** the pure helpers are tested for real:
  - `codeHelp`, `moreLinks`, `menuPages`, `serverSettingsOpen`;
  - `wordmarkStart`, `logoShift`;
  - the contrast sums.
- **What is weaker:** the screens are checked by matching lines in their
  source. That shows the code is there, not that it behaves. This project
  has no rendering tests, so it is the house style.
- **One gap matters for the brief:** nothing checks that only a successful
  sign-in saves the server address.
- **Fix:** add a check that `saveApiUrl` is called only in `begin` and in
  Settings' `changeApiUrl`, never in `checkApi`, `authApi` or "Check
  address".

## Checked and OK

### 1. Web sign-in

- **The server address line is gone.** No address and no "(running)".
- **The can't-reach line shows only when needed:** only when `/health`
  fails, with "Try again" (`Auth.tsx:127-134`).
- **The "database was reset or replaced" notice** still shows on the
  sign-in step (`notice`, `:125`).
- **The error codes are unchanged.** Only the messages for network
  failures and timeouts changed. The codes `network` and `timeout` stay
  (`client.ts:96-98`, `sync/api.ts:101-103`), which `retry.ts:14` and the
  tests rely on.
- **"Update the app"** (`upgrade_required`, `client.ts:120-122`) is
  unchanged.

### 2. Email-code screens

- **The short line and the folded details:** `codeHelp` gives one short
  line. The folder details sit under "Where's my code?":
  - on the web, a native `<details>`;
  - on the phone, a `FoldTitle` that reports "expanded" to screen readers.
- **When the details show:** for `outbox` and for an unknown delivery, on
  verify and on reset, on both apps.
- **Made-up addresses:** the wording stays right. They always go to the
  file, and both texts say so.
- **Code length and lifetime:** taken from `CODE_LENGTH` and
  `CODE_TTL_MINUTES`.

### 3. Phone server address

- **When it is open:** `serverSettingsOpen` opens the part when nothing is
  saved, or when NAMI cannot be reached. A user's own tap wins.
- **The checks are guarded:**
  - a failed opening check, or a failed check before a sign-in call, opens
    it again;
  - an old "Connected to NAMI." is cleared;
  - a slow failed opening check cannot override a later answer.
- **Saved only after a successful sign-in.** The address is saved only in
  `begin` (`AppContext.tsx:203-211`), after a successful sign-in, and in
  Settings' explicit change (`:238-243`).
- **Checking never saves.** `checkApi` and `authApi` only check, and
  "Check address" does not save.

### 4. Sync issues

- **In the menu only while there are issues:** web `moreLinks`, phone
  `menuPages`.
- **Always reachable:**
  - from Settings, with the count (web `Settings.tsx:100-107`, phone
    `Settings.tsx:94-97`);
  - from the web header badge and the flash link;
  - from the phone Home banner (`common.tsx:31`).
- **Routes unchanged:** the web route `#/sync` and the phone tab `issues`.
- **The phone's "database reset" and "download fresh" panels** in Settings
  are still there.

### 5. Wording sweep

- **Empty states:** the phone's are plainer.
- **Nothing the system depends on changed:** routes, storage keys, error
  codes and sync are as before (see the file list above).

### 6. Logo piece

- **The layout never moves.** Only `transform` and `opacity` change, on the
  web and on the phone. N and MI keep their space, so the piece and the
  form never move.
- **When it plays:**
  - on the web, on hover (also over the piece) and on keyboard focus, with
    a visible focus ring;
  - on the phone, once on open, and a tap replays it;
  - nothing shows until the reduced-motion setting is known, so it never
    jumps.
- **Reduced motion:** the whole N<logo>MI shows at once, with no
  animation, on both apps.
- **No new packages:** it uses React Native's own `Animated` and plain CSS.
- **Screen readers** read it as "NAMI".
- **One judgement call:** on the web, the piece is a focusable image
  (`tabIndex 0`). The keyboard requirement needs that. It is the first tab
  stop in the frame.

### 7. Text links

- **Contrast:** muted `#5a6873` on `#ffffff` is about 5.7:1. `#9aa9b2` on
  `#161f25` is about 6.9:1 (my own sums). Both are above 4.5:1 on the
  panel and on panel 2.
- **Underline on hover and focus:** on the web, underlined on hover and on
  keyboard focus. On the phone, underlined while pressed.
- **Tap size:** phone links are 44 points tall or more.
- **Same actions, one solid button:** the links do the same things as
  before, and the main action is the only solid button.
- **Still outlined buttons, not links:**
  - the PIN offer's "Skip for now";
  - the error-only "Enter the code from the email" and "Create an account
    with this email".

  They are not solid, so the rule holds. Turning them into links would
  only be for consistency.

### README "Final look checklist" (`README.md:855` on)

- It matches the code.

### Typecheck and tests

- **Typecheck:** `npm run typecheck`, exit 0.
- **First full run (08:17):** 3 tests in two API files hit the 30-second
  limit while another full run was still going. No API file changed, and
  both files passed alone at 08:21 (37 tests).
- **Clean full run (08:21):** 50 files, 620 tests passed.

## Pre-existing (not counted in this round)

- **(a) Confirmed.**
  - After a "not verified" sign-in, `problem` and `pending` stay when the
    email is edited (web `Auth.tsx:176-202, 242-245`; phone
    `SignIn.tsx:218-235, 271`).
  - "Enter the code from the email" then opens Confirm with the new email
    and the old password already filled in, so it is not asked.
  - Confirming then answers "The password is wrong".
  - Fix: clear `problem` and `pending` when the email or username changes.
- **(b) Confirmed.**
  - Phone `Settings.tsx:39-46`: the `me()` call's error is ignored, so
    `loaded` stays false.
  - "Edit details" stays greyed out (`:181`), with no message and no retry
    until Settings is opened again.
- **(c) Confirmed.**
  - Web `PinOffer`: a server error from `setPin` goes only to the general
    error box.
  - The sign-up form maps server details onto fields (`Auth.tsx:48-57`);
    the PIN offer does not.
  - Cosmetic: the message is still shown.

## Scope

- **Not opened:** any `.env*` file, `apps/api/.data` or `dev-outbox`. One
  `find` by modified time listed the file names under `apps/api/.data`. It
  read only their dates and changed nothing.
- **Not done:** no server, build or install; no git, network or email.
- **No code changed.** The `code-review` skill was not run, because it needs
  git.

## Re-check (logo fix) (2026-12-26, about 08:50)

**Why this round exists.** In the browser, the web logo did not react to
the mouse. My first review missed it, because I accepted tests that only
look for lines of code. This time I worked out what the browser does from
the real CSS and layout. The points that only a real browser can confirm
are listed at the end.

**Verdict: OK.** No must-fix and no should-fix. There is one nit (N1).
The M1 and M2 items from the first review are fixed:

- "Try again" now says "Checking…" while it checks;
- `TextLink` is now read out as a button.

### 1. Hit-testing: does the mouse reach the piece?

- **Stacking.** `.auth-frame` is positioned but has no z-index, so it is
  not a stacking context. Its three children share one stacking order:
  - `.auth-shape`: absolute, z-index auto, `pointer-events: none`. Its
    spans inherit that, so the outline never takes the mouse.
  - `.panel`: relative, z-index 1, see-through.
  - `.auth-logo`: absolute, z-index 2.

  There are no pseudo-elements on the frame, the panel or `.login`. So at
  every point inside the piece, the top element is the `h1.auth-logo` or
  one of its children, and `.auth-logo:hover` matches.
- **Hidden letters.** N and MI stick out of the narrow piece but are
  clipped by its `overflow: hidden`, and clipped parts never receive the
  mouse. So the hover area is exactly the visible piece: `.logo-bg` has
  the same top, right, width, height and corners.
- **Stable, no flicker.** Both widths are anchored top right, with the
  same height, and the narrow box sits inside the wide one.
  - While the piece widens, it grows only to the left, so the cursor stays
    inside.
  - It shrinks only after the cursor has left.
  - A cursor in the wide-only strip while the piece is narrow is not over
    it, so nothing happens.

  So no loop of hover on, hover off is possible.
- **Touch browsers:** hover sticks until the user taps elsewhere. That is
  usual and acceptable.

### 2. Clicks on the form

- **The piece covers only its own box:** at most 200 x 76 px, or
  148 x 60 px at 420 px wide or less.
- **No control sits under it.** In every step (sign in, create account,
  confirm, forgot, reset, PIN offer), the panel's first child is the title.
  - The title is at least `--lh - 1rem` tall, then has a gap below it, so
    the first control starts about 16 px below the piece.
  - Its `padding-right: calc(var(--lw-open) + var(--g))` keeps the text
    left of the piece at any width.
- **The 8 px gap** belongs to the see-through panel and does nothing.

### 3. The animation logic

- **Browser support:**
  - `@property`: Chrome and Edge 85+, Safari 16.4+, Firefox 128+.
  - `:has()`: Chrome and Edge 105+, Safari 15.4+, Firefox 121+.

  Both are fine in current browsers.
- **Without `@property`:** `--lw` changes in one step instead of moving
  smoothly. N and MI still fade and slide, because they use opacity and
  transform. That is acceptable.
- **Without `:has()` (old browsers only):** the widening rule is dropped.
  The letters still show on hover, but the narrow piece clips them.
- **The shape stays one rounded rectangle.** The arm, the inside corner,
  `.logo-bg` and the piece all read the same inherited, animated `--lw`,
  so they move in step.
  - The inside corner's circle is centred on the centre of the logo
    piece's corner arc (frame's right edge - `--lw` + `--r`, `--lh` - `--r`),
    with radius `--r` + `--g`.
  - So the gap stays even at every width in between, at both sizes and at
    420 px wide or less.
  - The hover rule (`:has`, more specific) wins over the small-screen
    `.auth-frame` rule.
- **Reduced motion:** the piece is wide and nothing moves. The global
  `transition: none !important` applies too.

### 4. The phone

- **The JavaScript driver is needed.** The native driver cannot animate
  `width`.
- **Piece and letters stay in step.**
  - The piece's `Animated.View` width and the letters both follow the same
    `progress` value.
  - The SVG outline follows it through a listener and state, at most one
    frame behind. The visible piece is the SVG; the `Animated.View` only
    clips the wordmark.
  - Re-rendering `AuthFrame` on each frame is cheap. The form is passed in
    as the same element, so React skips it, and `Wordmark` is memoised with
    a stable `motion` object.
- **Reduced motion:** 1 at once. Since this round it also switches over if
  the setting changes while the screen is open. Nothing visible shows
  before the setting is known, so there is no jump.
- **Tap target: 44 pt or more.** On Android a touch cannot reach outside a
  clipping parent, so `hitSlop` stops at the piece's edges. But the piece
  is at least 72 x 72 pt (60 on a narrow phone), and the row plus its
  10 pt slop covers most of it.

### 5. The title keeps the wide room: agree

- **Why:** if the title followed `--lw`, it would re-wrap during the
  animation, so the form would jump on every hover.
- **The cost:**
  - an empty strip beside the narrow piece, about 124 px on the desktop;
  - titles wrap earlier ("Confirm your email" on two lines).

  Two lines still fit within the title's minimum height on the desktop,
  so nothing moves.

### 6. The tests

The new stacking test (`final-look-logo-web.test.ts:70-81`) **would fail**
if:

- the panel's z-index were the same as the piece's again, or higher;
- either z-index were removed;
- the piece stopped being positioned;
- the shape took the mouse;
- the panel moved before the piece in the page.

So it catches the bug of this morning.

It **would not catch** other ways to cover the piece:

- a new element above it;
- `pointer-events: none` on the piece;
- a parent's stacking or overflow change.

It is still a static model of the CSS, not a hit test.

### N1 (nit): one reduced-motion rule depends on `:has()`

- **Where:** `apps/web/src/styles.css:1738-1739`.
- **What:** in the reduced-motion block, `.auth-frame` and
  `.auth-frame:has(...)` share one selector list. A browser without
  `:has()` drops the whole rule. So the piece would stay narrow with the
  full wordmark clipped.
- **Fix:** give plain `.auth-frame` its own rule there; wide-and-still
  does not need `:has()`. This only matters for old browsers.

### Only a real browser or phone can confirm

- **Hover:** that hover really reaches the piece in Chrome, Edge and
  Firefox. For example, in DevTools,
  `document.elementFromPoint(x, y)` at the piece's centre and near its
  left edge should return the `h1` or a child, both narrow and wide.
- **Smoothness:** that the width moves smoothly, with no seam at the inside
  corner or the outline in between.
- **Fit:** that N<logo>MI fits in 200 px and in 148 px with the real system
  font. The test uses generous letter widths, but it is an estimate.
- **The phone:** how smooth the JavaScript-driven animation looks on a real
  phone, and the tap area on Android.

### Checks (re-check)

- `npm run typecheck`: exit 0.
- `npm test`: 50 files, 628 tests passed, at 08:49.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network. No code
  changed.
