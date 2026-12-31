# Blast UI review

Pages and catalog examples import the same component from
`apps/web/src/components/blast-ui`. The dev catalog at `/dev/ui` shows every
example. Application code never imports examples. Keep requests, accounts,
routing and signing in feature code. Pass view data and callbacks to shared UI.

The live site is the reference for how a screen should look. The catalog is
for the states the live site rarely shows: missing data, long names, errors,
busy buttons and empty lists.

## First read

Apply the [one-second read](BLAST-DESIGN-SYSTEM.md#direction). Compare the same
state on phone and desktop. Pair a populated row with a row missing data or a
badge. Keep the action in place when a price ticks or a new hand appears.
Label fixture replays separately from live observations.

## Before changing a page

1. Run `npm run dev -w @blast/web` and open `/dev/ui`. Search for the existing
   control, then its containing block. Each example opens alone at
   `/dev/ui/frame/<id>?theme=dark|light`. Check the phone width and both themes.
2. Reuse it. If a capability is missing, extend the component. When replacing
   duplicate UI, migrate callers and remove the old branch in the same change.
   `npm run lint:ui` fails on a file no route can reach; a test, a catalog
   example or a `/dev` page does not count as a use. It also fails on a class
   in a CSS module that no component reads and on a token nothing reads: delete
   the style with its last use.
3. **Examples are required only for a new shared component** in `blast-ui`:
   add a sibling `*.example.tsx` that renders it. Add more states when they
   are easy to break, such as long or missing data. Feature components and new
   variants of an existing component need no example. Use stable IDs and
   realistic data. An example file renders on the server, so it cannot pass a
   function (`onClick`, `onCopy`, a URL builder) to a client component; put the
   handlers in a sibling `.example.client.tsx` and render that instead.
   Feature screens outside `blast-ui` that need a fixture go in
   `apps/web/src/app/dev/ui/screens/`.
4. Regenerate with `npm run generate:ui-catalog -w @blast/web` and run
   `npm run lint:ui`. Run `npm run catalog:check -w @blast/web` with local Chrome
   or set `CHROME_BIN` to a Chromium executable. It builds the catalog
   into a folder of its own and serves it, unless `CATALOG_ORIGIN` names a
   running server. `CATALOG_ONLY=id,id` reruns a few frames and
   `CATALOG_SKIP_BUILD=1` reuses the last build. A frame fails if it does not
   mount or hydrate, or throws. Never edit generated files.
5. For a change to a shared part, token or stylesheet, compare the whole catalog.
   Build it on the base and on your branch, serve both, and run
   `BEFORE=<origin> AFTER=<origin> npm run catalog:compare -w @blast/web`. It
   photographs every frame at its widths in both themes, lists the ones that look
   different and saves those pairs outside the repository. Look at each pair and
   explain it in the PR. No approved pictures are stored, so none can go stale.
   `COMPARE_SAME=1` fails on any difference, for a change nobody should see.
6. Show the same task before and after at the same width, with the same data.
   Name the relevant DP numbers, observable change, tradeoff and regression
   test. Mark outstanding cases explicitly.

## Required review

For each applicable control show rest, hover, keyboard focus, press, selection,
disabled with reason, busy, success, failure and retry. For data show zero,
empty, partial, missing, stale, long, tiny and extreme values. Verify theme,
phone, desktop, tab order, dismissal, restored focus, reduced motion and live
updates. Review the chart with its real candle renderer and recorded fixtures.
No live credentials or transactions. Never hide a quote to show an action.

CI checks catalog freshness, mounts every catalog frame in Chromium and runs
the existing UI rules. The change check fails when a new shared component has
no example that renders it, or when an example state is removed while its
component still exists.

## Home review

- `foundations-home` samples the active tokens and reads computed typography
  from the actual desktop and phone blocks. Open it with `?theme=light` to
  compare themes.
- `markets-home-snapshot` replays 27 rows of public dev figures from
  14 Dec 2026. Artwork, real addresses, chart history and wallet state are
  excluded. `markets-home` uses synthetic rows, including charts.
  Focus Quick Buy, tab to Sell, open it and dismiss with Escape.
- `markets-home-phone` uses the phone screen fixture. Change lanes and
  filters, simulate new rows or a low balance, and check 320 and 390 px.
- The Chromium check covers row and action geometry, the header fade, the
  long-ticker fixture and the type hierarchy. Review actual live motion and
  contrast separately. This fixture cannot sign or submit a transaction.

### What to compare on Home

Use the same viewport and captured row in both builds. JJ on desktop has
one holder, $31 in volume, a $1.3K cap and a −0.4% change. Its sample wallet
has no position; `markets-home` holds every coin, so use it for the Sell menu.

| Design Audit principle | Before | Expected result |
| --- | --- | --- |
| DP-17, DP-51 | The trade overlay obscured the cap and change. | Both figures stay above the horizontal actions on hover, focus and while Sell is open. The holder count and volume remain readable. |
| DP-08, DP-36 | Showing the actions could move the next target on a long symbol. | The row reserves space before interaction. Every desktop Home list row stays 72 px tall. Compare `markets-graduated-rows` at 349, 372, 401, 442 and 512 px. Tickers and actions share one line. Holders and volume align below it. The chart shrinks and grouped links fold into More before the ticker shortens. On touch desktops Copy shares the links menu when links exist. In `markets-untraded-row`, First buy cannot intercept Copy or project links. The phone Buy target stays at least 44 px tall. |
| DP-29, DP-30 | A 20 px heavy title and a hard divider competed with 16 px caps. | The lane fades into the list. Title and cap are 18 px at weights 650 and 550. Desktop tickers stay 16 px. At 390 px, the cap goes from 14 to 15 px, the ticker stays 14 px and standard rows stay 64 px tall. |

On phones, watch the metadata rotation long enough to see both holders and
volume. Every row shows the same one at the same time. Copy and link icons in a
coin row use `--row-icon`, a step behind the words. Positions and Following are
plain words on phones, and only a chosen one has a fill. Check compact screens separately. At 320 px the cap uses the existing
12 px compact size. Test with actual quotes and icons on dev before release.
