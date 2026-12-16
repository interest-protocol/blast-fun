# Blast UI review

Pages and stories import the same component from `apps/web/src/components/blast-ui`.
Storybook is the place to inspect it. Application code never imports stories.
Keep requests, accounts, routing and signing in feature code. Pass view data and
callbacks to shared UI. Give an internal part a named state in its parent when
it has no independent use.

## First read

Apply the [one-second read](BLAST-DESIGN-SYSTEM.md#direction). Compare the same
state on phone and desktop. Pair a populated row with a row missing data or a
badge. Keep the action in place when a price ticks or a new hand appears.
Label fixture replays separately from live observations.

## Before changing a page

1. Run `npm run storybook -w @blast/web` from the root. Search for the existing
   control, then its containing block. Check the phone view and both themes.
2. Reuse it. If a capability is missing, extend the component. When replacing
   duplicate UI, migrate callers and remove the old branch in the same change.
3. Put every distinct variant and visible outcome in sibling `Name.example.tsx`.
   Use stable IDs, meaningful names and realistic data. Use a sibling
   `.example.client.tsx` for interactive fixtures. Keep the array server readable.
   Provide editable arguments for variable data in Playground. The generated
   stories, /dev/ui and the Markdown index share the same examples.
4. Regenerate with `npm run generate:ui-catalog -w @blast/web`. Restart Storybook
   when adding, deleting or renaming states. Run `npm run lint:ui` and
   `npm run storybook:build -w @blast/web`. Run `npm run storybook:check -w @blast/web` with local Chrome or set
   `CHROME_BIN` to a Chromium executable. Never edit generated stories.
5. Link the affected stories in review. Show the same task before and after at
   the same width, with the same data. Name the relevant DP numbers, observable
   change, tradeoff and regression test. Mark outstanding cases explicitly.

## Required review

For each applicable control show rest, hover, keyboard focus, press, selection,
disabled with reason, busy, success, failure and retry. For data show zero,
empty, partial, missing, stale, long, tiny and extreme values. Verify theme,
phone, desktop, tab order, dismissal, restored focus, reduced motion and live
updates. Review the chart with its real candle renderer and recorded fixtures.
No live credentials or transactions. Never hide a quote to show an action.

CI checks catalog freshness, generated story parity, Chromium mounting and the existing UI rules.
The change check identifies named component exports, missing companion files,
removed literal example IDs and added literal union variants in common prop
names. Use named exports. Keep feature orchestration separate. These checks
cannot infer all data branches, visual duplication or runtime behavior. The
reviewer must compare the state list with the actual public API and reject
uncovered states. Existing indirect coverage still needs individual review.

## Home review

- **Foundations / Home theme and type** samples the active tokens and reads
  computed typography from the actual desktop and phone blocks. Switch between
  dark and light, then Full, Subtle and Off in the toolbar.
- **Markets / Home Snapshot** replays 27 rows of public dev figures from
  14 Dec 2026. Artwork, real addresses, chart history and wallet state are
  excluded. **Markets / Home** uses editable synthetic rows, including charts.
  Focus Quick Buy, tab to Sell, open it and dismiss with Escape.
- **Markets / Home Phone** uses the phone screen fixture. Change lanes and
  filters, simulate new rows or a low balance, and check 320 and 390 px.
- The Chromium check covers row and action geometry, the header fade, the
  long-ticker fixture and the type hierarchy. Review actual live motion and
  contrast separately. This fixture cannot sign or submit a transaction.

### What to compare on Home

Use the same viewport and captured row in both builds. JJ on desktop has
one holder, $31 in volume, a $1.3K cap and a −0.4% change. Its sample wallet
has no position. Switch **held** on to check the Sell menu.

| Design Audit principle | Before | Expected result |
| --- | --- | --- |
| DP-17, DP-51 | The trade overlay obscured the cap and change. | Both figures stay above the horizontal actions on hover, focus and while Sell is open. The holder count and volume remain readable. |
| DP-08, DP-36 | Showing the actions could move the next target on a long symbol. | The row reserves space before interaction. Every desktop Home list row stays 72 px tall. Compare the Graduated Rows story at 349, 372, 401, 442 and 512 px. Tickers and actions share one line. Holders and volume align below it. The chart shrinks and grouped links fold into More before the ticker shortens. On touch desktops Copy shares the links menu when links exist. In Untraded Row, First buy cannot intercept Copy or project links. The phone Buy target stays at least 44 px tall. |
| DP-29, DP-30 | A 20 px heavy title and a hard divider competed with 16 px caps. | The lane fades into the list. Title and cap are 18 px at weights 640 and 550. Desktop tickers stay 16 px. At 390 px, the cap goes from 14 to 15 px, the ticker stays 14 px and standard rows stay 64 px tall. |

On phones, watch the metadata rotation long enough to see both holders and
volume. Check compact screens separately. At 320 px the cap uses the existing
12 px compact size. Test with actual quotes and icons on dev before release.
