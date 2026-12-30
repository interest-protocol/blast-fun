<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## First read

**Design for a one-second read.** Apply the [Blast frontend rules](../../AGENTS.md#frontend-design)
from the first layout through the final subtraction pass. Follow the
[shared direction](../../docs/design-system/BLAST-DESIGN-SYSTEM.md#direction)
for hierarchy, real-time feedback and Blast’s voice. Check what changed, why it
matters and what the trader can do on both phone and desktop.

## Every page meets the same standard

A new or reworked page keeps its own layout and flow but must feel like
Create vesting (`/vesting/new`), the reference to measure against, not a
template to copy:

- **Hierarchy.** Decide what the trader reads first, second and third. The
  first is large and bold in the display face; the rest steps down in size,
  weight and contrast. Order comes from type and space, not extra words.
- **Hit.** One confident primary action in Blast pink, always in view. Show
  the real thing: coin marks, amounts with units, live progress.
- **Finish.** Matte cards on the background like Home. No borders or nested
  boxes unless they mark a real boundary. Shared kit components and tokens only.
- **Colour has one meaning.** Pink is the primary action, amber needs the
  trader (with a tap to the fix), red failed, green done or up.
- **Nothing moves unless the trader moved it.** A card keeps its height before,
  during and after an action: reserve space for status lines, progress, errors
  and badges. A disclosure opens below its trigger with the shared motion and
  never moves the control just tapped. Run the `fix-layout-shift` skill.
- **Aligned, tappable rows.** Comparable rows line up with or without data,
  badges or errors; figures are tabular and end on one edge. A whole row is
  the tap target, never only its icon. Controls are sized to their content.
- **No friction.** After success the form resets itself and the result stays
  until the next one starts. Locked content can still be searched, scrolled
  and copied. A blocked action says why and leads to the fix.
- **Less text.** No subtitle that explains the obvious, no label that repeats
  a placeholder. Put secondary facts a short scroll away or behind a
  clearly labeled control.

Before the PR, show desktop and 390px phone with realistic data, empty and
full, beside Create vesting, and confirm alignment and that nothing shifts.

## Component consistency

Apply this to every component, from a shared button to a single screen’s
dialog, including changes to styles, copy or the data that selects a view.

1. Before editing, trace the callers and list what changes the visible result
   or available actions. Two coins, accounts or records that render the same
   way cover one state. Include differences within populated data, such as
   incoming and outgoing transfers or one-way, two-way and mixed wallet groups.
2. Share rendering for equivalent cases. Keep hierarchy, color meanings,
   alignment and controls consistent across variants. Explain any intentional
   difference. When fixing a mismatch, add a regression test that exercises
   both the missed case and the case that already worked.
3. Compare each distinct presentation on phone and desktop in both themes.
   Check the live page and use labeled catalog examples or fixtures for
   hard-to-reach states. For wallet groups, compare the diagram, header and
   wallet list. Record each state, evidence and any gaps in the PR.
4. The independent reviewer checks the list against the affected code paths
   and holds approval for missing coverage or unexplained differences.

## Check visual changes in the dev catalog

There is no Storybook. The live site is the reference for how a screen looks;
`/dev/ui` (in `next dev` and on dev.blast.fun) shows the shared components in
the states the live site rarely shows. Search the catalog first and reuse an
existing block for repeated patterns. Only a new shared `blast-ui` component
needs an example (`*.example.tsx`); feature components and new variants of
an existing one need none. Exercise both themes and phone and desktop layouts.
Include a before/after comparison, the relevant Design Audit principle IDs and
remaining unverified behavior. See [the review rules](../../docs/design-system/UI-CATALOG.md).

## Generated files: never edit these by hand

Three files under `src/components/blast-ui/` are written by a generator. Editing one
directly works until the next run, then your change is gone and the `--check` gate fails:

- `kit/kit.css` — `python3 scripts/port-kit.py`, from
  `docs/design-system/boards/2026-12-02-home-v2/{Main,Mobile}.dc.html`. To change it,
  edit the board and re-run. Phone rules come from `Mobile.dc.html` and land under
  `max-width: 760px`; desktop from `Main.dc.html` under `not all and (max-width: 760px)`. The phone
  wallet sheet reuses the desktop wallet panels, so their classes (`PHONE_BORROWS` in the
  script) take the desktop rules on the phone too; add a class there when a panel part
  shows unstyled at 390px. Only the
  boards' `<style>` blocks are ported — inline `style=` on board markup is board-only,
  and the app mirrors it by hand in the matching `.module.css`.
- `CATALOG.md` — `node scripts/generate-ui-catalog.mjs`.
- `kit/catalog/registry.gen.ts` — the same generator.

Each takes `--check`, which writes nothing and fails when the file is stale. Run all
three before committing any Home V2 change.

## Interface quality

For new work follow [the kit guide](../../docs/design-system/BLAST-DESIGN-SYSTEM.md#building-a-page-on-dev).
Import controls from `#web/components/blast-ui/kit/` and consume the shared
`blast-ui.css` theme. Add variants there. Run `npm run lint:ui` from the repo
root before handoff. Keep compatibility imports confined to existing call sites.

Use the [Blast UI skill](../../.claude/skills/blast-ui/SKILL.md) for the implementation
and review steps. The [design system](../../docs/design-system/BLAST-DESIGN-SYSTEM.md)
owns web design decisions. Use the Trader Arcade checks for live activity and
emotional feedback. The [live figure rules](../../docs/design-system/BLAST-DESIGN-SYSTEM.md#trading-surfaces-and-live-figures)
are available in a standalone checkout. Keep exact amounts in base units.
Show the same task before and after.

Use up/down chevrons only when a tap reveals or hides content or opens a
picker. Reserve left/right chevrons for navigation. For missing fields,
use an amber `AlertCircleIcon` and a short action that focuses the field.
Skip chevrons on retries, resets, scroll actions, status and price changes.

Follow [Grouping and dividers](../../docs/design-system/BLAST-DESIGN-SYSTEM.md#grouping-and-dividers)
on every route. Use space for hierarchy and let short screens scroll. Run
`composition.test.ts` and check open and closed states in the browser. Explain
any structural line or nested surface in review, including the boundary it marks.

For inline address and creator bylines, use
[`CopyAddress`](src/components/blast-ui/CopyAddress.tsx). Its leading icon, label,
and shortened value are one copy button with shared hover, focus, and feedback.
Copy the exact underlying wallet or coin tag. Keep profile navigation separate.
Check hover and clipboard values on both a presale and a bonding coin page.

### Competitive comparison and readability

Follow the Blast UI skill's [competitive benchmark gate](../../.claude/skills/blast-ui/SKILL.md#competitive-benchmark-gate).
Its trading references are Axiom, Fomo, Pump.fun and Viper. Familiar interaction,
readable real data and verified controls across breakpoints are release criteria;
a polished screenshot alone is insufficient. Record comparisons and remaining gaps
with the PR evidence.

A coin chart's first view must give price-direction and high/low context at every
breakpoint, with holders and volume visible. Two isolated candles fail when more
useful history exists. Compare the plot's height against the complete mobile
header and controls, including browser chrome and the Trade dock; overflow-only
checks do not establish readability. Follow the skill's chart acceptance gate.

Coin detail charts default to USD market cap across launch versions and venues.
Provide circulating supply to the [shared chart valuation](src/components/launchpad/chart/chart-market-cap.ts).
Verify that each route with a USD quote rate and circulating supply selects
market cap for a fresh visitor. Preserve explicit chart-unit choices.

## Global CSS never depends on chunk order

Next orders global CSS by the import graph, so any import can reorder it. On 2026-12-08 a
font import in the root layout (#381) moved `blast-ui.css` ahead of `globals.css`, and the
base `button { min-height: 2.8rem }` beat the kit's equal-specificity reset: every Home
button grew to 45px. So:

- `src/app/globals.css` stays inside its one `@layer mission-base` block. Every other
  sheet is unlayered and beats it whatever the order. Never add another `@layer`.
- Outside that layer, never size an element (width, height, min/max, padding,
  font-size) through an unscoped element selector such as `button` or `img`. Scope it to
  a class or `[data-…]` root, or put the base rule in the layer.
- A touch target grows its hit area (a `::after` inset or `pointer: coarse` padding on
  the component), never the base `button` rule.

`src/app/global-css-cascade.test.ts` enforces the first two in `npm test`.

That test is the automatic half. The other half is a check after every dev deploy,
because each PR's own check only covers its own change: compare Home (List and Grid),
a coin page with Buy/Sell open, and the footer against the previous dev deploy, at
desktop width and at phone width (390 px). Older dev deploy URLs keep serving; find
them in Vercel. Any change in size, spacing or active state the PR did not intend
blocks archiving the chat until it is fixed.

## Active wallet

Transaction screens use `useActiveWallet()` for the address selected in the account menu.
Hosts that read the signer at submit time use `useActiveWalletQuery()` with the shared
query client. Linked wallets are account inventory for settings and portfolio views.
Keep embedded-key access in signer adapters and verify the reviewed address again
before sending a transaction.

## Navigation and state

Use Next.js links and router methods for navigation. Put shareable filters in
the URL and transient UI state in React. Use browser history state when Back
or Forward must restore something specific to that visit, such as a list’s
scroll position. Reuse [list restoration](src/components/blast-ui/list-restoration.ts)
for lists that need this behavior.

## Platform first

Reuse Blast UI primitives. For behavior they do not cover or changes to a
primitive, check platform guidance for dialogs, popovers, forms, layout,
scrolling, viewports and keyboard handling.

- Run `DISABLE_TELEMETRY=1 npx -y modern-web-guidance@1.0.0 search "<generic query>"`
  followed by `DISABLE_TELEMETRY=1 npx -y modern-web-guidance@1.0.0 retrieve "<id>"`.
  Keep the telemetry setting, use queries without project, coin or person names
  and limit commands to `search`, `retrieve` and `legacy-scan`.
- Use Baseline Widely available features. Use feature detection and a native
  fallback for Newly available features. Check Safari behavior. The browser floor is
  Chrome, Edge and Firefox 111+ and Safari 16.4+.
- Record `Modern Web Guidance: <guide ids used>` or `none` in the PR.

## Shared page copies

A twin route under `src/app/**/shared-page/` is a stored copy many visitors
get. It must not read viewer data, cookies, request headers or the query; its
backend reads sign `SHARED_RENDER_ADDRESS`. See
[page cache](../../docs/security/page-cache.md).

## Pictures of a screen at phone width

A component rendered to static markup with its own `.module.css` can be photographed at
390 without a dev server: put it in a 390-wide `<iframe>`, which gets its own viewport,
so the phone rules apply inside it while the window stays wide and several cases fit
side by side. Three traps, each of which has already cost a session an hour:

- **Serve the folder over http.** Two `file://` documents both have origin "null" and
  are cross-origin to each other, so nothing outside a frame can read it or measure it.
- **Grow each frame from a load handler inside the page**, not from a tool call: the
  browser tools reload the page between commands, so heights set by one call are gone
  by the next.
- **The full-page flag is `agent-browser screenshot --full`.** A wrong long form is ignored and leaves a viewport
  crop, and a shell fallback after it exits 0, so the file is named for a case the
  picture does not contain. Open every capture and look for the specific thing it is
  meant to prove.

**Give the frame the kit's real tokens, never a hand-written `:root`.** A stand-in
theme block in the fixture is how a made-up `ink-3` colour came to be used in
`launch-card.module.css`: the fixture defined it, so the colour looked right in
every picture, and the app has no such token — the scale is `--ink`, `--ink-2`,
`--muted`, `--faint`. Copy the `:root` and dark blocks out of
`src/components/blast-ui/blast-ui.css` instead, and a token the app lacks shows up
as the unstyled text it really is.

Such a frame carries the component's own CSS and none of the kit, so every shared
control renders unstyled. Judge layout, wrapping, order and disabled state from it;
judge how a control looks on dev.

## A locked field reports that it is not locked

The launch card locks a group with `<fieldset disabled>`, which is the right
control: everything inside becomes inert, unfocusable and excluded from
submission. But **`input.disabled` and `input.readOnly` both report `false` on a
control inside it** — those properties reflect the element's own attribute, not
the disablement it inherits. Measured in Chromium:

```
<fieldset disabled><input><button>
input.disabled → false        input.matches(":disabled") → true
button.disabled → false       button.matches(":disabled") → true
```

So a check that reads `element.disabled` on the page concludes a locked field is open,
and a banner saying the settings are fixed looks like a lie the page tells.
**Ask `el.matches(":disabled")`**, which is the question the trader's keyboard
asks.

## Loading UI

Use shared skeletons for pending content and `LoadingIndicator` with
accessible status labels for pending actions. Keep an action and its neighbors
the same size and position through idle, pending, success and error. Reserve
space for the label and overlay or swap feedback within that space. Verify
pending, success and failure with a delayed response. A successful empty
read shows the empty state.


Chart context is judged by the visible move, never a candle-count target. Historical
candles skip intervals with no trades and retain their actual timestamps, OHLC and
volume. Inactive time must not consume the viewport or force daily candles. Start
with readable recent price structure, highs/lows and the latest position; older
returned history remains available by pan/zoom. Explicit Live mode draws
every second, except that a silence takes five bars at most. Never fabricate trades or discard real flat-price candles. Do not
claim lifetime coverage from a capped history page. Benchmark the actual move on
mobile and desktop; preserve explicit choices and inspected views.

## A green check can answer a different question

`scripts/react-doctor-gate.mjs --base <ref>` judges complexity against
`scripts/react-doctor-complexity-legacy.json`. It is **not** the React
diagnostics step. CI runs both, and reading the ledger's "matches" as the React
check passing let an array-index key reach the gate on 2026-12-12. The
diagnostics command, from the repo root and pinned as CI pins it:

```
npx --yes react-doctor@0.9.17 . --yes --verbose --scope lines --base origin/dev --blocking warning
```

`apps/web`'s `doctor:react:diff` script diffs against `origin/main`, which on a
dev branch reports a pile of files the branch never touched. Pass the branch's
real base.

Two more things that step does that are easy to misread:

- `--scope lines` judges changed lines, so **moving code re-arms every latent
  finding inside it**. A clean gate on an earlier commit says nothing about a
  later one that only moved a block.
- The gate runs its steps so that one red step cannot hide another. Read the
  whole `gh run view --log-failed` output: that run failed twice, on the React diagnostics
  *and* on `custom-properties.test.ts`, and either failure alone looks like the
  whole story.

## Running the checks

Run react-doctor with CI's own flags (`--no-parallel --no-supply-chain
--no-telemetry`); without them the verdict differs, so a clean local run proves
nothing about the gate.

Follow the [repository review policy](../../AGENTS.md#pr-reviews). Check the
changed flows visually, fix issues and verify again before final review.
Classify trading and wallet behavior under the root policy even on `dev`.
