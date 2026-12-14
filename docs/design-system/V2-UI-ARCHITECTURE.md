# How V2 web builds interfaces

Status: **proposed** (2026-12-02). Planning only; nothing here is built yet.
Owner of the decision: Jose. Scope: the V2 pages in `apps/web`, starting with
Home and the coin page. V1 pages keep working and are not rewritten.

## The problem in one example

The coin page is next. It needs the same coin row Home shows (ring, ticker,
live market cap, change, ⚡ quick buy) and the same Quick buy amount menu.
Today those parts live inside Home's folder
(`social/app-home/AppHomeRow.tsx`, `QuickBuy.tsx`) and import helpers from
three other page folders (`coins/`, `coin-home/`, `post/`). The coin page
builder can either copy them (two rows that drift apart) or import from
Home's folder (a page reaching into another page). Both are wrong. This plan
gives such parts one home, one name and one way to find them, so every V2
page is composed from shared parts instead of rebuilding rows, buttons,
sheets and boxes.

## Decision summary

| Topic | Decision |
| --- | --- |
| Model | Copy the shape of open UI libraries: four layers (tokens, primitives, components, blocks) under pages. |
| Ownership | Keep the code ours, in this repo ("open code"). No npm UI kit, no copy-in CLI. |
| Behaviour primitives | **Base UI** (`@base-ui/react`, already a dependency) is the one headless library. No second one. |
| Styling | Keep CSS modules and `blast-ui.css` tokens. No Tailwind, no runtime CSS-in-JS. |
| Variants | Keep `variant` / `size` / `tone` props rendered as `data-ui-*` attributes. No `cva`. |
| Composition | Adopt Base UI's `render` prop on blocks whose element varies; compound parts as `Thing.Root` / `Thing.Part`; `data-slot` on every part. |
| New layer | **Blocks**: trading parts (coin row, coin card, quick buy, live figure, bonding ring) in `blast-ui/blocks/`. |
| Promotion | A page part moves to blocks when a second page needs it, or a planned V2 page will. First: Home coin row and Quick buy. |
| Discovery | A generated catalog (`blast-ui/CATALOG.md`) listing every component and block, checked by `npm run lint`. Agents read it first. |
| Skills | `blast-ui` owns *which part*; `trader-arcade` owns *how it feels*. Remove "calm/restrained" wording that conflicts. |

The sections below give the reasons, the reference evidence and the steps.

## 1. What we have today

Read on `dev` at `60dd9c1c` (2026-12-02).

- **Library.** `apps/web/src/components/blast-ui/`: 61 component files, 24 CSS
  modules, plus models and hooks (180 files with tests). One flat
  folder.
- **Tokens.** `blast-ui.css`: colour roles (`--ink`, `--muted`, `--card`,
  `--raised`, `--action`, `--up`, `--down`, lane colours `--c-lane-*`),
  radii, motion (`--t1`…`--t4`, eases; `motion-tokens.ts` for scripts), light
  and dark sets. Pages use the variables; hex values live only here.
- **Variants.** Components take typed unions (`variant`, `size`) and render
  them as `data-ui-variant` / `data-ui-size`; CSS modules style the
  attributes (`Button.tsx`, `Controls.module.css`). This is the same idea as
  a variant table, without a library.
- **Behaviour.** Base UI 1.9 (15 source files) already powers `Popover`, `Tooltip`,
  `Collapse`, `Disclosure`, `BlastMenu`, `AccountBalance`, `ServiceStatus`
  and the `TokenPicker`. `Sheet` is built on Base UI `Dialog`; its drag
  gestures, layers and viewport handling are ours.
  `Popover.tsx` re-exports Base UI's parts and adds one `PopoverSurface`.
- **Guards.** ESLint rules `blast-ui/shared-patterns` and
  `blast-ui/shared-controls` stop hand-built tab rows, chevrons, empty
  states and `.btn` markup outside the library, with legacy ledgers that may
  only shrink.
- **Docs.** `BLAST-DESIGN-SYSTEM.md` (708 lines of rules) and the repo skill
  `.claude/skills/blast-ui/SKILL.md` (a "Need → Use → Never" table).
- **Sound and motion.** `blast-feel/` (synth sounds), `LiveFigureCue`,
  `motion-tokens.ts`.

What works: V2 Home composes `Button`, `Segmented`, `Sheet`, `Popover`,
`TextField` and `CoinArtwork`, with no hard-coded colours.

What is missing:

1. **No layer for trading parts.** Everything above a button is page code.
   The coin row, the coin card, the ⚡ button, the live market cap pulse
   (`social/coin-home/use-price-tick.ts`), the bonding ring and the row glow
   all live in page folders, and page folders import each other
   (`AppHomeRow` imports `coins/swap-model`, `coin-home/home-model`,
   `coin-home/use-price-tick`, `post/PostMedia`).
2. **Two coin marks.** `blast-ui/CoinMark.tsx` and `social/post/PostMedia`'s
   `PresaleMark` both draw a coin's icon.
3. **No uniform composition.** Base UI parts take `render`; ours do not, so
   a row that must be a link in one place and an `li` in another gets forked.
   Few parts carry `data-slot` (11 lines in non-test `.tsx` files).
4. **No index an agent can read.** The skill's table covers about 20 parts;
   the other 40 components are found only by reading the folder.
5. **Conflicting voice.** `BLAST-DESIGN-SYSTEM.md` opens with "calm financial
   product hierarchy … restrained rounded groups", and the `blast-ui` skill
   asks for "restrained" feedback, while `trader-arcade` (Jose, 2026-11-28)
   asks for loud, live, bullish screens and wins.
6. **No record of what a PR used.** PRs do not say which UI skills were
   loaded or which shared parts were reused or added.

## 2. How the reference libraries are built

Read from each provider's own docs and source on 2026-12-02. Facts with
their source are in [Appendix A](#appendix-a-reference-evidence).

| Point | shadcn/ui | Radix Primitives | Base UI | Ark UI + Park UI | Blast today |
| --- | --- | --- | --- | --- | --- |
| Layers | "Not a component library … how you build your component library." Registry item types split `ui`, `component`, `block`, `page`, `hook`, `lib`, `theme`, `style`, `base` | Unstyled primitives only | Unstyled parts plus `useRender`, `mergeProps` | Ark: headless parts on Zag state machines. Park: the styled layer on Ark and Panda CSS | Tokens and components; no block layer |
| Composition | Radix flavour: `asChild`. Base flavour: Base UI `render`. `data-slot` on every part | `asChild` on every part; the child must spread props and forward its ref | `render` takes an element or `(props, state) => …`; class names combine, handlers both run, refs kept | `asChild` (single child), `ark.*` factory; `data-scope` / `data-part` / `data-state` hooks | Base UI parts take `render`; ours do not. Little `data-slot` |
| Variants | `cva`: `variant` and `size` with `defaultVariants` | none | none (`className` / `style` may be functions of state) | Panda slot recipes keyed by part anatomy | Typed unions → `data-ui-*` attributes → CSS modules |
| Tokens | CSS variables in `:root` and `.dark`; `--x` / `--x-foreground` pairs; radius scale from one `--radius`; `oklch()` | none | none (exposes positioning variables such as `--anchor-width`) | Panda preset tokens | `blast-ui.css` roles, light and dark |
| Distribution | Copy-in: `shadcn add` writes source you own; `registry.json` plus `registry-item.json` (files, dependencies, `registryDependencies`, `cssVars`); namespaced and private registries | npm (`radix-ui` unified package, 1.8.1) | npm (`@base-ui/react`, 1.9.0) | npm (`@ark-ui/react`, 5.40.1) | Our own code in the repo |
| Accessibility | Inherits its base library | Roles, keyboard, focus; names and context left to you | Roles, keyboard per APG, focus (`initialFocus` / `finalFocus`), form association; focus styles, contrast and names left to you | Zag machines; `asChild` children must stay accessible | Base UI where used; our floors (44 px, names, focus) by rule |
| Docs | Per component: preview, install, usage, labelled examples, API table, base switcher | Guide per primitive | One `.md` page per part and handbook topic | One page per part per framework | One long rules doc; skill table of about 20 parts |
| Agents | `llms.txt`, an MCP server, an agent skill that reads `shadcn info --json`, `shadcn docs <name> --json` | none found | `llms.txt`; a `.md` twin of every page | `llms.txt` per framework; an MCP server page | None beyond the skill |

Two points shape the plan:

- shadcn made Base UI its default base in July 2026, keeping Radix (and React
  Aria) as options. The library we already ship is now the reference's
  default.
- shadcn's Base docs warn against `<Button render={<a />} nativeButton={false} />`,
  because Base UI always sets `role="button"`. For a link that looks like a
  button they apply the button's variant classes to a plain `<a>`. Our
  `ButtonLink` already does this.

### What we take, and what we leave

| Idea | Source | Verdict | Why |
| --- | --- | --- | --- |
| Open code: the team owns and edits every part | shadcn | **Keep** (already true) | No wrapping or overriding a vendor's styles; agents read the source |
| Copy-in CLI and registry | shadcn | Skip (for now) | It shares parts across many apps; we have one web app. Revisit with a second app |
| A block layer above components | shadcn `registry:block` | **Build** | Our missing layer: trading parts shared by pages |
| One headless library for behaviour | Radix / Base UI / Ark | **Keep** Base UI as the dependency | Already installed and used in 15 source files; now the reference's default |
| `render` composition | Base UI | **Adopt** on blocks | One row that renders as `li`, link or menu item without a fork |
| `asChild` | Radix, Ark | Skip | A second composition model to learn |
| `data-slot` on every part | shadcn | **Adopt** | Stable hooks for CSS, tests and agents |
| `cva` / `tailwind-variants` | shadcn, tailwind-variants | Skip | They compose utility class strings; we use CSS modules and attributes |
| Tailwind and `@theme inline` | shadcn | Skip | A rewrite of 24 CSS modules and every page, for no user-visible gain |
| Panda CSS recipes | Park UI | Skip | Same reason; a second styling build |
| Role / foreground token pairs | shadcn | **Change** partly | Keep our role names; add pairs only where a fill carries text (`--action` already has white text) |
| Machine-readable index for agents | shadcn, Base UI, Ark `llms.txt`, MCP, skill | **Build** `CATALOG.md` | A generated file is enough for one repo; an MCP server is not needed |
| Per-part docs with examples | shadcn, Base UI | **Build** example files | Real states next to the code; tests render them |

## 3. Target architecture

### Layers

| Layer | What it is | Where | May import | Example |
| --- | --- | --- | --- | --- |
| 0. Tokens | CSS variables, motion tokens, sound kinds | `blast-ui/blast-ui.css`, `motion-tokens.ts`, `blast-feel/` | nothing | `--up`, `--c-lane-new`, `--t2` |
| 1. Primitives | Behaviour and accessibility, no look | `@base-ui/react` (dependency); our own behaviour on top where needed (`Sheet` gestures over Base UI `Dialog`) | React, Base UI | `Popover.Root`, `Menu`, `Tabs`, `Dialog` |
| 2. Components | Styled, token-only, domain-free parts | `blast-ui/` (flat, as today); shared drawing parts such as `charts/Sparkline` count as layer 2 | layers 0–1, `#web/lib` formatters | `Button`, `Segmented`, `TextField`, `EmptyState`, `Sheet` |
| 3. Blocks | Trading parts: one coin, one figure, one action; data in by props | `blast-ui/blocks/<area>/` | layers 0–2, `@blast/core` contracts and pure models | `CoinRow`, `CoinCard`, `QuickBuyButton`, `QuickBuyMenu`, `LiveFigure`, `BondingRing` |
| 4. Screens | A page: reads data, holds state, lays out blocks | `components/social/<page>/` (V2: `app-home/`, the coin page) | everything below; never another screen folder | `AppHome`, the V2 coin page |

Rules (ours, from the reference model):

- **Imports go down only.** A layer never imports a layer above it. A screen
  never imports another screen's folder; if it wants to, the part is a
  block that has not been promoted yet.
- **Blocks do not fetch.** A block takes a view model (`coin`, `figures`,
  `quick`) and callbacks. Live hooks (`useHomeLive`, pool streams) stay in
  screens and pass figures down. That keeps a block the same on Home, the
  coin page, search and portfolio, and keeps one live read per screen
  (workspace "Scale" rule). Blocks add 0 requests per second; each
  promotion PR's requests-per-second line says so. Page-wide clocks (Home's
  one-second `useSecondTick`) move with the block as a shared hook, still one
  timer per page.
- **Blocks own their effects.** The market-cap pulse, the arrival glow and the
  bonding ring's gold step are part of the block, so every page gets the same
  live motion for the same real event (`trader-arcade`: effects come from real
  events).
- **Page-specific extras are slots.** Something only one page shows inside a
  block (Home's `SolidActivity` cue from `launchpad/activity`) is passed in as
  a child or a part (`CoinRow.Extra`), so the block does not import it.
- **Components stay domain-free.** A component knows nothing about coins; a
  block does. `CoinArtwork` and `CoinMark` sit on the line: they stay where
  they are and blocks use them.

### Folder layout

```text
apps/web/src/components/
  blast-ui/
    blast-ui.css            tokens (layer 0)
    motion-tokens.ts
    Button.tsx …            components (layer 2), flat as today
    blocks/                 layer 3, new
      coin/
        CoinRow.tsx         CoinRow.Root, .Mark, .Name, .Meta, .Figures, .Action
        CoinRow.module.css
        CoinCard.tsx
        BondingRing.tsx
        CoinLinks.tsx
      figure/
        LiveFigure.tsx      market cap / price with the pulse on a real change
        Change.tsx          signed change with window
      trade/
        QuickBuyButton.tsx  ⚡ one-press buy into the trade sheet
        QuickBuyMenu.tsx    amount, pay coin, slippage (popover / sheet)
        quick-buy-model.ts
      README.md             the promotion rule (below), one paragraph
    CATALOG.md              generated index of every component and block
  blast-feel/               sounds (layer 0), unchanged
  social/<page>/            screens (layer 4), unchanged paths
```

Why inside `blast-ui/`: the lint rules already treat
`components/blast-ui/` as the owner of shared patterns, the skill already
points there, and one import root (`#web/components/blast-ui/…`) is easier to
find than two.

### Naming

- Components and blocks: PascalCase nouns, one per file (`CoinRow.tsx`).
- Compound parts: `CoinRow.Root`, `CoinRow.Mark`, … exported from one file,
  the Base UI and Radix convention. A simple block may also export one
  ready-made composition (`<CoinRow coin figures action />`) built from its
  parts, so a page that wants the default writes one line and a page that
  wants a different order composes the parts.
- Every rendered part sets `data-slot="coin-row-mark"` (kebab-case,
  block-part), so CSS, tests and agents can target parts without class
  names. The coin page can restyle the row's figures through the slot from
  its own module if it truly must; the default is a variant.
- Variant props use only these names: `variant` (look), `size` (geometry),
  `tone` (meaning: `up`, `down`, `warn`, lane). Values are short words.
- Models and hooks: kebab-case files (`quick-buy-model.ts`), as today.

### Composition: `render` on blocks, links stay links

Base UI composes by a `render` prop and ships `useRender` so your own parts
can do the same (Appendix A). Per its docs, a
component combines its own default props with the caller's through
`mergeProps` before handing them to `useRender`, and `ref` takes one ref or
an array; PR 5 follows the docs' example rather than assuming more. Plan:

- Blocks whose root changes element by context (`CoinRow.Root`,
  `CoinCard.Root`) take `render` through `useRender`, so the coin page can
  render a row as an `li`, a `div` or a menu item without forking it.
- A root that holds an action (⚡ in `CoinRow.Action`) is never a link: HTML
  does not allow a button inside a link. The coin link stays on the name and
  stretches over the row (as Home does today with `.stretch`), so the link
  and the action are siblings. A root may render as a link only when the
  block has no action part.
- `Button` stays a native `<button>`. A place that looks like an action stays
  `ButtonLink`, which puts the button's attributes on a plain link. This is
  the pattern shadcn's own Base UI docs recommend, because rendering a link
  through a Base UI button adds `role="button"` to it.
- No `asChild`. We already use Base UI; two composition models would teach
  agents two ways.

### Variants

Keep the current pattern: a typed union prop → a `data-ui-*` attribute → a
CSS module rule. It gives typed variants, no runtime cost and no class
strings to merge, which is what `cva` and `tailwind-variants` exist to solve
for utility classes. Rules (ours):

- A visual difference a second page needs is a variant on the part, never a
  `className` override from the page.
- `className` stays on every part for layout only (grid area, margin).
  Lint can later flag a page module that sets colour, radius or shadow on a
  shared part's class.

### Tokens and theming

Keep `blast-ui.css` as the single token source. Name tokens in three steps
(ours, mirroring the semantic-token model the references use):

1. **Palette** (raw): `--blast-light-pink`, hex values. Only `blast-ui.css`.
2. **Roles** (what it means): `--ink`, `--muted`, `--card`, `--up`, `--down`,
   `--action`, `--c-lane-new|mid|done`. Components and blocks use these.
3. **Part variables** (local): a block may set one variable from a role, as
   Home does with `--lane`. Pages never set palette or role values.

Add the arcade's heat tokens as roles when the first block needs them
(arrival glow strength, pulse colour, gold step), so "louder for a bigger
event" is one table, not numbers in page CSS.

### Accessibility

Base UI gives focus management, keyboard support and ARIA wiring for its
parts. Ours to keep: accessible names on icon-only buttons (already typed in
`IconButton`), 44 px touch targets, visible focus (`--focus-color`), reduced
motion, and screen-reader text for live figures (`sr-only` "Market cap").
Blocks carry these once, so pages stop re-solving them.

### Docs, examples and discovery

- **Catalog** (`blast-ui/CATALOG.md`, generated). One row per exported
  component and block: name, layer, one-line purpose (from its JSDoc),
  variants and sizes (from its prop types), slots, and the screens that use
  it. A script writes it; `npm run lint` (part of `npm run gate`) fails when
  it is stale. Agents read this file
  before building; it replaces the hand-kept table in the skill.
- **Examples.** Each block gets `<Block>.example.tsx` with its real states
  (loading, unpriced, live, long ticker, sale, graduated). Tests render the
  examples. [Storybook](STORYBOOK.md) and /dev/ui use those same examples.
  Every visual component and variation requires coverage in the same change.
- **PR record.** Create `.github/pull_request_template.md` (the repo has
  none today) and add the same lines to the workspace `pr` skill: "UI skills loaded" and
  "Shared parts used / added / promoted". Reviewers check the second line
  against the diff.

### Distribution: why not copy-in or a package

Our code already lives in our repo and we edit it freely, which is the
point of the copy-in model. A registry CLI solves sharing across many apps;
we have one web app. A published package would add versioning with no
second consumer. Rule (ours): revisit only if a second web app (admin,
boost-web) needs the same blocks; then a registry built from `CATALOG.md`
is the first step, not an npm package.

## 4. The promotion rule

A part moves from a screen folder into `blast-ui/blocks/` when **any** is
true:

1. A second screen needs it (V1 or V2), or
2. A planned V2 page in the current slice list needs it, or
3. Another screen already imports it from a screen folder.

To promote, the PR must (all ours):

- Move the part and the pure helpers it needs down a layer: helpers to
  `@blast/core` or `blast-ui/blocks/<area>/*-model.ts`; nothing left
  importing a screen folder.
- Take data by props; leave fetching and live subscriptions in the screens.
- Keep the look and behaviour identical on the source screen (same
  captures before and after, same tests passing).
- Add the example file and regenerate the catalog.
- Name the promotion in the PR's "Shared parts" line.

A part that only one screen uses stays in that screen's folder. Do not
promote on a guess.

### First promotions

Parts below are functions inside `app-home/AppHomeRow.tsx` (row, card,
ring, figures, ⚡) and `app-home/QuickBuy.tsx` (menu, fields, footer).

| Part today | Block | Needed by | Helpers to move |
| --- | --- | --- | --- |
| `AppHomeRow` | `CoinRow` (Root, Mark, Name, Meta, Figures, Extra, Action) | Home, coin page (holders, similar coins), search, portfolio | `homeCoinHref`, `homeCoinKey`, `homeBuyRoute`, `tradeCoinOf` from `coin-home/home-model` (see note); `ringOf`, `changeText` and the `LiveFigures` type from `app-home-model`; `statKey` and `Trail` from `app-home-live`; `useSecondTick` from `use-home-live`. `Sparkline` (`charts/`) is used as layer 2; `SolidActivity` comes in through `CoinRow.Extra` |
| `AppHomeCard` | `CoinCard` | Home grid, coin page "more coins" | as above |
| `RingMark` | `BondingRing` | rows, cards, coin page header | `ringOf` |
| `MarketCap`, `Change` + `usePriceTick` | `LiveFigure`, `Change` | every live number (ANS-6 headline, rows, portfolio) | `social/coin-home/use-price-tick.ts`, and the `HomeTrade` type it takes from `coin-home/use-home-prices` |
| `QuickBuyButton` | `QuickBuyButton` | Home rows, coin page header | `quickBuyAction` and the `QuickBuy` / `QuickPay` types (`app-home-model`), `encodeTradeAction` (`coins/swap-model`) |
| `QuickBuyMenu`, `QuickFields` | `QuickBuyMenu` | Home footer, coin page trade panel | `app-home-model` quick-buy constants; `coinFigure` (`coin-home/home-model`); balances come in as a prop, read by the screen from `useShellPortfolioContext` |
| `QuickBuyFooter` | stays on Home | Home only | uses `QuickBuyMenu`; `pnlText` stays with it |
| `PresaleMark` (`post/PostMedia`) | merge into `CoinMark` (its own PR, see step 4b) | every coin icon (11 files use it, mostly V1) | add `PresaleMark`'s sizes (72, 20) and `badge` to `CoinMark`; V1 captures before and after |

Note on `coin-home/home-model.ts`: it imports from `post/`, `feed-ui/`,
`home/` and `launchpad/discovery`. `homeBuyRoute` and `tradeCoinOf` use only
`@blast/core` and move as they are. `homeCoinHref` needs `presaleHref` from
`feed-ui/shell-bridge-model`, so PR 3 starts by moving that link helper down
(into `blocks/coin/` or `@blast/core`) with it, leaving the screen imports
behind.

Later candidates, promoted when their second user arrives: rank motion
(`coin-home/use-rank-motion.ts`), buy pops and the tape dot, the stream
status pill.

## 5. Migration path

Each step is one small PR into `dev`, checked live on dev.blast.fun, with no
visual change unless it says so. V1 pages keep working; they only see import
paths change where a moved helper had V1 callers.

| # | PR | Done when |
| --- | --- | --- |
| 1 | This plan | Merged after Fable review and Jose's go |
| 1b | The skill and design-doc wording changes (section 6) | Skills say find-before-build and trader-arcade precedence |
| 2 | Catalog script, `CATALOG.md`, staleness check in `npm run lint`, new PR template | `npm run lint` fails on a stale catalog; new PRs show both lines |
| 3 | Split the pure route helpers out of `coin-home/home-model`; promote `CoinRow`, `CoinCard`, `BondingRing`, `LiveFigure`, `Change` | Home looks and moves the same at 390 and 1414 px; Home tests pass; no `app-home` import of another screen folder for these parts |
| 4 | Promote `QuickBuyButton` and `QuickBuyMenu` | Same as 3; the coin page can import them |
| 4b | Merge `PresaleMark` into `CoinMark` | V1 and V2 captures unchanged at every size, badge included |
| 5 | `render` (Base UI `useRender`) on `CoinRow.Root` and `CoinCard.Root`; `data-slot` on every shared part | One caller renders a row as a different element; captures unchanged |
| 6 | Lint `no-cross-screen-imports` with a shrink-only ledger, as the existing rules do | New cross-screen imports fail lint |
| 7 | V2 coin page composes the blocks | No new row, figure or ⚡ code in the coin page folder |

Steps 3 and 4 come before the coin page, so the coin page is the first
screen built the new way. Steps 2, 5 and 6 can run beside them.

Not in this plan: moving V1 screens onto blocks. When a V1 screen is
redesigned into V2 it adopts the blocks then.

## 6. Skill and doc changes

### `blast-ui` skill (`.claude/skills/blast-ui/SKILL.md`)

1. **Add step 0, "Find before you build".** Open `blast-ui/CATALOG.md`.
   Reuse a component or block. If a part you need exists in another screen
   folder, promote it (section 4) in the same PR instead of copying it.
2. **Replace the library table** with a pointer to the catalog plus the few
   "Never" lines that the lint cannot catch. Do this in PR 2, together with
   the catalog; PR 1b keeps the table, so agents never point at a missing
   file.
3. **Precedence line** near the top: "How a screen *feels* (motion, colour,
   sound, celebration, copy) follows `trader-arcade`. Where this skill or
   `BLAST-DESIGN-SYSTEM.md` says calm, quiet or restrained, that applies to
   the frame (layout, navigation, labels), not to live market events."
4. **Remove "restrained"** from the benchmark gate sentence, and the
   competitor product names in that same paragraph (workspace rule), ("Utility actions
   use consistent hover and press feedback with visible keyboard focus").
5. **Layer rules** in one short list: imports go down, blocks do not fetch,
   blocks own their effects, variants not overrides.
6. **PR record step:** list loaded UI skills and shared parts used, added or
   promoted.

### `trader-arcade` skill (workspace `.agents/skills/trader-arcade`)

1. In `references/heat.md` "Website building blocks", point at
   `blast-ui/CATALOG.md` and the `blocks/` paths once promoted, instead of
   page-folder paths that move.
2. Add one rule to `SKILL.md` "Six checks", section 3 (Heat): "An effect lives in the block that shows
   the event, so every screen gets it. Add or change an effect in the block,
   not on one page."
3. Keep line 14's "Components and tokens come from the repo's own UI
   standard", and add: "In `apps/web` that standard is `blast-ui`; read its
   `CATALOG.md` before adding any element."

### `BLAST-DESIGN-SYSTEM.md`

Rewrite the opening "Direction" paragraph: a plain, still frame and a loud,
live game, with a link to `trader-arcade` for the game and to this file for
the layers. Mark the older "calm", "restrained" and "restraint" lines ("Direction",
the Emil skill note in "Approved direction and provenance", the restraint
rules near the owner exceptions, and "Shared control material") as
frame-only.

## 7. How we will check it worked

- **Reuse:** the V2 coin page PR adds no coin row, live figure or ⚡ code of
  its own (diff check), and imports nothing from `social/app-home`.
- **Same look:** promotion PRs show before and after captures of Home at 390
  and 1414 px, light and dark, with no difference.
- **Live:** after promotion, market cap and change still pulse on a real
  change on Home, on one coin of each kind (bonding, sale, graduated).
- **Found by agents:** a fresh subagent asked "build a holder row for the coin
  page" with only the skill and the catalog picks `CoinRow` without being
  told.
- **Guarded:** the cross-screen lint ledger and the catalog check stay green
  and only shrink.

## Appendix A: reference evidence

Versions from `npm view` on 2026-12-02: `@base-ui/react` 1.9.0 (the old
`@base-ui-components/react` name stopped at 1.0.0-rc.0), `radix-ui` 1.8.1,
`@ark-ui/react` 5.40.1, `shadcn` 4.23.1, `class-variance-authority` 0.7.1
(1.0 in beta), `tailwind-variants` 4.1.0, `react-aria-components` 1.22.1.

- shadcn, intro and ownership: https://ui.shadcn.com/docs
- shadcn, Base UI as default (2026-07), Radix kept, `-b radix|base|aria`:
  https://ui.shadcn.com/docs/changelog and https://ui.shadcn.com/docs/cli
- shadcn, registry item schema and types:
  https://ui.shadcn.com/docs/registry/registry-item-json ;
  registry setup: https://ui.shadcn.com/docs/registry/getting-started ;
  namespaces and auth headers: https://ui.shadcn.com/docs/registry/namespace
- shadcn, theming tokens: https://ui.shadcn.com/docs/theming
- shadcn, Button (Base): https://ui.shadcn.com/docs/components/base/button
  (the `render={<a />}` warning); source
  `apps/v4/registry/bases/base/ui/button.tsx` in github.com/shadcn-ui/ui
  (`data-slot="button"`, `buttonVariants` via `cva`)
- shadcn, agents: https://ui.shadcn.com/llms.txt ,
  https://ui.shadcn.com/docs/mcp , https://ui.shadcn.com/docs/skills
- Radix, composition (`asChild`):
  https://www.radix-ui.com/primitives/docs/guides/composition ;
  accessibility: https://www.radix-ui.com/primitives/docs/overview/accessibility ;
  unified package: https://www.radix-ui.com/primitives/docs/overview/introduction
- Base UI, composition (`render`, merge rules):
  https://base-ui.com/react/handbook/composition.md ; styling:
  https://base-ui.com/react/handbook/styling.md ; accessibility:
  https://base-ui.com/react/overview/accessibility.md ; `useRender`:
  https://base-ui.com/react/utils/use-render.md ; index:
  https://base-ui.com/llms.txt
- Ark UI, composition and styling:
  https://ark-ui.com/react/docs/guides/composition ,
  https://ark-ui.com/react/docs/guides/styling ; index:
  https://ark-ui.com/llms.txt
- Park UI: https://park-ui.com (styled layer on Ark and Panda). Its recipe
  and token pages could not be loaded on 2026-12-02; its exact conventions
  are not verified here.
- cva: https://cva.style/docs/getting-started/variants ; tailwind-variants:
  https://www.tailwind-variants.org/docs/introduction

Not verified: shadcn's blocks page (404), Park UI recipe conventions, and
whether `useRender` covers every case named in section 3 (read its page
before PR 5).
