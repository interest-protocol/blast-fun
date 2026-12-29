---
name: blast-ui
description: Blast web UI standard. Load it before building, changing or reviewing any user-facing UI or CSS in apps/web (pages, components, sheets, styles, copy), so new work composes the shared library and keeps the approved 2026-10-27 identity.
---

# Blast UI standard

**Design for a one-second read.** Before changing a component, read the
[design direction](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#direction)
and [Home hierarchy](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#home-hierarchy).
Name what a trader should see first, second and third. Check a glance at phone
and desktop widths with full, missing and optional data.

Apply the [component consistency checks](../../../apps/web/AGENTS.md#component-consistency)
to every component. Identify distinct presentations before editing, record
the evidence for each in the PR and check it against the diff before approval.

**Immediacy.** Keep the controls stable as real activity arrives. Verify a
fresh trade, a quiet period and recovery when changing a live surface. The
[web standard](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#trading-surfaces-and-live-figures)
governs the result. Use Trader Arcade for event checks when available.
Respect [web audio settings](../../../docs/social/audio.md).

**Check it in `/dev/ui`.** Follow the [component review rules](../../../docs/design-system/UI-CATALOG.md).
Search the [catalog](../../../apps/web/src/components/blast-ui/CATALOG.md)
first and reuse what is there. A new shared component needs one example; other
changes need none. Include before and after evidence and relevant Design Audit
principle IDs.

## Competitive benchmark gate

Mobile density is a screen-wide hierarchy decision, not a series of exceptions for individual elements. Keep decision-critical figures and controls visible; omit repeated explanations and shorten secondary metadata. Use familiar copy, explorer and information icons where context makes the action clear, with an accessible name and a 44px touch target. An address action can show its label and copy icon without the address value, but must still copy the full value. Keep creator, dates and description available on tap. Do not remove essential metric or unit labels, shrink type, or invent unfamiliar symbols to save space. Compare these choices with the same mobile task in at least two leading trading products; record when a website redirects to its native app instead of claiming mobile coverage. Utility actions use consistent hover and press feedback with visible keyboard focus.

Treat a trading header as one information hierarchy. Put identity, address and useful links together; group market cap, price and available market facts; place controls directly above the plot. A single secondary fact must not create an otherwise empty row. Trade age belongs beside price context, with full trade details in the chart or activity. On narrow containers, fold secondary metadata into a working Details control before reducing type or touch targets. Verify short screens with the actual fixed Trade dock mounted, including after hydration.


Before designing a new or substantially changed screen, inspect at least two leading
products for the same task (for trading, two leading trading products); record any inaccessible surface instead of claiming it was checked. Use the
browser, not remembered screenshots. Match viewport, theme, timeframe, units and
candle density; explicitly record unavailable assets or incomparable data.

The benchmark establishes a minimum for clarity, legibility and familiar control
placement, not permission to copy branding. Use Blast's actual components and
tokens. Depart from a familiar convention only for an observed benefit that can
be demonstrated with working controls. Do not call a design better based only
on taste or a static mockup.

Keep a `Before | After | Why` comparison covering hierarchy, typography, density,
control placement and interactions. Include baseline and candidate captures,
reference URLs, viewing conditions and unresolved gaps. Recheck the comparison
before release; a gap must be fixed or explicitly accepted by the user.

### Chart acceptance

- **Decision context is mandatory at every breakpoint.** The first view must show enough real traded history to judge the current price against meaningful recent highs, lows and direction, with holders and 24h volume immediately visible when known. Two isolated candles fail when useful history is available. Evaluate positive-volume candles in the visible window, not only candle thickness or an absence of overflow. Adapt the initial interval to available width and activity; preserve explicit links, manual timeframe choices and inspected views. A genuinely new coin with little history shows that truth, never fabricated candles.
- **The chart dominates mobile.** Compare plot height with the entire identity/market/control header using a short browser viewport and the real Trade dock. Keep the primary token/value row compact; secondary figures belong in Details. Require the price plot to be larger than its header and controls together on a typical phone. On the shortest screens keep a readable minimum plot and allow normal scrolling instead of collapsing it. Verify the app's computed light/dark theme, not just a media override.

- Default candle bodies are visually distinct from wicks at every supported size.
  Dense histories show a readable recent window, with older data reachable by
  pan/zoom. Do not fit all history by reducing bodies to hairlines. Use the chart
  library's spacing and viewport APIs; never widen candles by changing OHLC data.
- Check dense, sparse, flat and volatile real histories. Separately verify the
  small-data and empty/error/loading states. State any unavailable test data.
- Keep timeframe/range, price or market-cap, and currency choices clearly grouped
  and discoverable. Keep mobile controls in a predictable position; do not hide
  essential choices without an accessible menu showing the selected value.
- Exercise interval/range switches, pan, zoom, reset, resize and live updates.
  Updates must not repeatedly override the user's viewport. Check the mobile
  trade sheet and navigation in expanded and collapsed states.
- Verify real app components and data at 320, 407, 768, 1054 and 1414 px in both
  themes. Text stays at least 12 px and coarse-pointer targets at least 44 px.
  Tighten excess gutters and repeated headings without sacrificing readability.
- After deployment, repeat the breakpoint and interaction checks on the authorized target URL, normally dev.
  Verify the deployed revision and the affected flows.
- The independent reviewer checks the benchmark evidence and interactions as
  well as captures. Screenshots alone cannot satisfy acceptance.
- **Chart context** is judged by the visible move, never a candle-count target. Historical
  candles skip intervals with no trades and retain their actual timestamps, OHLC and
  volume. Inactive time must not consume the viewport or force daily candles. Start
  with readable recent price structure, highs/lows and the latest position; older
  returned history remains available by pan/zoom. Explicit Live mode keeps
  every second while a coin trades, and shortens a silence to its first few seconds, so a
  quiet coin shows its latest trades. Never fabricate trades or discard real flat-price candles. Do not
  claim lifetime coverage from a capped history page. Benchmark the actual move on
  mobile and desktop; preserve explicit choices and inspected views.

## Layers

Pages sit on shared parts: tokens, then Base UI behaviour, then components (`blast-ui/`), then blocks (`blast-ui/blocks/`; trading parts such as a coin row or Quick buy), then screens (`social/<page>/`).

- **Imports go down only.** A layer never imports a layer above it. A screen never imports another screen's folder; if it wants to, the part is a block that has not been promoted yet.
- **Blocks do not fetch.** A block takes a view model and callbacks. Live hooks stay in the screen and pass figures down, so each screen makes one live read.
- **Blocks own their effects.** The pulse, glow and ring step live in the block that shows the event, so every screen gets them. Add or change an effect in the block, not on one page.
- **Variants, not overrides.** A look a second page needs is a `variant`, `size` or `tone` on the part, never a `className` override. `className` is for layout only.

## Steps

0. **Find before you build.** Read `apps/web/src/components/blast-ui/CATALOG.md` and reuse a component or block. If the part you need lives in another screen folder, promote it into `blast-ui/blocks/` in the same PR ([when a part moves](../../../apps/web/src/components/blast-ui/blocks/README.md)) instead of copying it. Done when you can name the shared part you reuse, or say why none fits.
1. **Name the decision.** Say what the person decides on this screen and which facts they need. Anything that serves neither is cut: captions that narrate the UI, repeated figures, decoration nobody asked for. Done when every element on the screen maps to a fact or an action.
2. **Compose from the library.** Use the kit guide. If no primitive fits, or the change adds key, scroll, viewport or form behaviour, run [Platform first](../../../apps/web/AGENTS.md#platform-first) before you build: the browser may already do it. Then add the variant to the shared primitive. Done when the change adds no hand-built tab row, field frame, chevron, empty state, pager, or styled `<a>`/`<button>`.
3. **Style with tokens only.**
   - Colours: `var(--ink|--ink-2|--muted|--card|--raised|--chip|--track|--action-fill|--up|--down|--warn|--info…)`.
   - Use the kit’s shared `--rd-*` radius tokens.
   - Lengths use rem (board px ÷ 16). Desktop keeps the browser's root size. At widths up to 760px, the root uses `clamp(1rem, 4.1026vw, 1.125rem)`. Use px for hairlines (≤ 1.5px), media queries and touch rules (44px targets, 16px input text).
   - Motion: `--t1`…`--t4` with `--ease-std` (`--ease-io` for on-screen movement, `--ease-drawer` for sheets); script imports `blast-ui/motion-tokens.ts`.
   - If a visual need is missing, add a variant to the shared primitive instead of local CSS.
   - Done when the diff has no new hex colour, px radius or ad-hoc shadow outside `blast-ui/`.
4. **Check every state.** Cover loading (shared skeletons), empty only after a confirmed read (`EmptyState`), error with recovery (`EmptyState role="alert"` plus a retry Button), and the data itself. Missing optional figures are omitted together with their label. Done when each state renders, or is proven by a test.
5. **Run the guard.**
   - From the repo root: `npx eslint <changed files>` (the `blast-ui/shared-patterns` and `shared-controls` rules) and `node --test scripts/shared-patterns.test.mjs`.
   - The ledgers in `scripts/eslint/*-legacy.json` and `scripts/shared-patterns-css-legacy.json` may only shrink. Lower them when you remove a legacy pattern; never raise them.
   - Done when both pass with the ledgers unchanged or lower.
6. **See it.**
   - Capture the real page at 320, 407, 768, 1054 and 1414 px, in light and dark.
   - Use the PR's Vercel preview or a local dev server; with no data locally, use the preview.
   - Check one left content edge, no overflow, 44px touch targets, visible neutral focus, and reduced motion.
   - Done when every changed route has captures at all five widths in both themes.
7. **Get an independent review.**
   - A different model reviews the captures and diff, and reports findings as a `Before | After | Why` table ranked P0–P3.
   - Resolve every P0–P2. Fix each P3 or list it as a follow-up.
   - Done when the review has no open P0–P2.
8. **Record it in the PR.** Add two lines to the PR description: "UI skills loaded" (for example `blast-ui`, `trader-arcade`) and "Shared parts used / added / promoted" (names from the catalog or blocks). Reviewers check the second line against the diff. Done when both lines are filled in.

## Shared implementation

Use the [kit guide](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#building-a-page-on-dev)
for control selection; it also says what replaces each [older control](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#older-controls).
Home’s matte toolbar uses the shared `Toolbar.module.css`, and the matte lanes
reuse `FadeCard.module.css`. Keep a content surface, a control, a floating menu and
live market feedback visibly different.

## Product checks

The guide owns the rules. Read [what is settled](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#what-is-settled)
and check the change against the
[numbered acceptance rules](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#mandatory-interface-acceptance-rules).
The ones a change misses most often:

| Changing | Rules |
| --- | --- |
| A form step or its Review | 13 spacing, 15 no repeated fact, 17 sticky action, 22 one way to edit, 24 folded rows |
| A money action | 16 one press, 18 say what is missing, 19 error codes, 28 readable while off, 29 signing steps |
| An amount, a ticker or a share | 10 exact values, 21 and 23 missing values, 25 never cut, 27 never rounded away |
| A list or a loading state | 20 reserved space after 300 ms, and [honest lists](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#product-hierarchy) |
| A page's shape | [shell and pages](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#shell-and-pages), [grouping](../../../docs/design-system/BLAST-DESIGN-SYSTEM.md#grouping-and-dividers) |

When the server lacks data a design needs, leave the element out and add a row to
[`docs/design-system/REDESIGN-DATA-GAPS.md`](../../../docs/design-system/REDESIGN-DATA-GAPS.md).
A UI change adds no new backend read.
