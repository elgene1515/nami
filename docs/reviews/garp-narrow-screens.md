# Garp review: narrow screens, cards scroll sideways (2026-12-26, 15:05)

Read-only review of Judai's round (approved by the user 14:29), made short
because the day is ending. I judged it from the code.

**Files read** (last changed 14:44 to 14:56):
- `lib/scrollx.ts`
- `ui.tsx` (`ScrollX`)
- `charts.tsx` (`FlowColumns`)
- `Home.tsx` (Recent activity)
- `Transactions.tsx` (`DayList`)
- the narrow-screens part of `styles.css`
- `HomeHero.tsx`
- the phone's `FlowColumns`, `Row` and day header, plus
  `narrow-phone.test.ts`

**Not run:** the suite. Wilms ran it at 14:59 (61 files / 810).

## Verdict

**OK.** I found nothing that breaks the page, blocks a click, or should
make the page scroll sideways. There is no must-fix. One item needs a look
in a real browser (B1).

## What I checked (code reading)

- **The page shouldn't scroll sideways.** Every box sits in plain block
  flow inside a card that can shrink:
  - Home: `.dash` grid, then `.chart-card` (`min-width: 0`), then
    `.flow` / `ScrollX`.
  - History: `main.content`, then `section`, then `details.fold`, then
    `.day-group`, then `ScrollX`, all blocks.

  So each box gets the card's width, and the wide content (chart
  `min-width: 300px`, lists `min-width: 20rem`, table with `nowrap`)
  overflows the box, where it is measured, not the page. Before the first
  paint, a layout effect measures and turns on `overflow-x: auto`
  (`data-scrolls`). Outside the boxes I found no fixed width over about
  250 px on these screens: the legend fits, the day header wraps, and
  `h1` / `.screen-head` already wrap.
- **Fades:** `pointer-events: none`, shown only on the side with more to
  see.
- **Day header and folding:**
  - The header is outside the box, and there are no negative margins any
    more, so nothing reaches over it.
  - Folding hides both the box and the `ul` (`hidden`), and
    `aria-controls` still points at the `ul`.
- **Tab stop:**
  - `tabIndex=0`, `role=group` and the label are present only while the
    box overflows, or while it has focus.
  - There is no programmatic focus, so it doesn't steal focus or trap it.
  - The focus ring sits inside the box.
- **Newest month first:**
  - Placed once, the first time the box overflows, in a layout effect, so
    before paint.
  - A phone turned to portrait later still gets it.
  - The observers (ResizeObserver, MutationObserver) and the scroll
    listener are all removed on unmount.
- **Table border change:** `separate` with spacing 0 gives the same look
  as before, since the cells have bottom lines only.
- **Phone claim: accepted.**
  - Chart: `Svg width="100%"`.
  - Table: five `flex: 1` cells.
  - Rows: the text side is `flex: 1` and single-line, and the amount keeps
    its own width.
  - Day header: the label side is `flex: 1`.

  So nothing can push the phone screen wider. At 360 pt a very large amount
  (for example ₱1,234,567.89) wraps onto two lines inside its table cell.
  That wrap is readable and is not an overflow.
- **R3: fixed.** The hero group is named with `aria-labelledby` pointing at
  its visible label (`useId`).

## Needs a real browser

- **B1 (check, possible change on wide screens):** `table.flow-table th,
  td { white-space: nowrap }` applies everywhere, not only on narrow
  screens.
  - Transactions' Charts at 900 px or more puts the table in a half-width
    card of about 330 px (the page is at most 780 px).
  - Before, "Dec 2026" could wrap to two lines. Now it can't, so with
    five-digit amounts the table may scroll sideways there (with the fade
    and the sticky Month column) instead of fitting.
  - It still works and hides nothing, but "wide screens unchanged" may not
    hold on that page. Home's wider cards (page up to 1040 px) should fit.
  - If it scrolls there and the user dislikes it, keep `nowrap` only on
    the amounts, or only below about 640 px.
- **Also browser-only:**
  - real scrolling with touch, trackpad and Shift+wheel;
  - that the measuring sees the overflow before the box scrolls;
  - how the fades look;
  - the clipped side shadows of the lists while they scroll;
  - checking 320 to 420 px end to end.

  The user should do this check at about 360 px.

## Nits (one line each)

- While a list scrolls, its side and top shadow are cut by the box.
  Cosmetic, narrow screens only.
- The left fade sits under the sticky Month column, so the table shows a
  line there instead. That is intended and fine.

## Checks

- Code reading only.
- **Not opened or listed:** no `.env*` file, `apps/api/.data` or
  `dev-outbox`.
- **Not done:** no server, build, install, git or network.
- **No code changed.**
