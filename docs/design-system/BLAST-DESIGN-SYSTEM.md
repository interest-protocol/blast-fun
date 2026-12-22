# BLAST.FUN interface direction

## Direction

**Design for a one-second read.** Blast should feel informative, fun and
immediate. In one glance, a trader should see what changed, why it matters
and what they can do. Decide which fact comes first, second and third.
Use size, weight, contrast and spacing to make that order visible.

- **Show the action.** On Home, identify the coin, show the move and keep the
  action in reach. Use the three matte lanes as the visual reference. Align
  comparable figures in the same columns. Reserve space for optional badges
  and missing data. Put secondary detail behind a tap. Keep costs, risks,
  blockers and the next step visible.
- **Let people see the market move.** A trade lands, the last price ticks,
  coins change hands, a trader you follow shows up. Show the real amount,
  direction and age where the event happened. Show the buyer or seller only
  when their identity is available for display. A holder count and a trade
  count answer different questions.
- **Build anticipation through immediacy.** Update a live chart tick by tick
  as fresh observations arrive. Give a small move a brief cue at the figure.
  Give a big trade or graduation a stronger response. Celebrate a real
  milestone once. Keep the price, chart scale, controls and focused row
  readable throughout. A quiet market can stay still. Never manufacture
  movement, urgency, gains or activity.
- **Keep the voice human.** Use short, literal labels. Make a win feel good
  and a setback easy to understand. Show losses, fees, stale data and failed
  actions plainly. Give a recovery action when one exists. On web, follow
  [the audio policy](../social/audio.md) for music and effects.

This is the current web standard. The [kit catalog](../../apps/web/src/components/blast-ui/CATALOG.md)
shows the components and [the UI catalog review](UI-CATALOG.md) describes the checks.
Skills help apply these rules. Dated boards, proposals, audits and comparisons
record their original context. Update this document when a design decision
changes and remove superseded instructions from the skills.

## Hover and focus in nested controls

Highlight the topmost action under the pointer. Match its visible shape and
keep the feedback inside its surface. A row can reveal actions on hover and
keep them visible while the pointer crosses into them. Only highlight the
row while its own link is the target. Leave the parent, artwork and siblings
at rest when a separate action takes over. Preserve selected and busy states.

A hover or press fill never touches what is inside it. Keep at least 0.75rem
between the fill's edge and any text, coin mark, badge or bordered child
(Jose, 2026-12-17: the Vesting schedule rows' fill ran flush into their coin
marks and Irrevocable badges). A row whose content lines up with its heading
bleeds the fill outward instead of indenting the content:
`margin-inline: -0.75rem; padding-inline: 0.75rem`. To find offenders on a
page, list every element a `:hover` rule fills whose inline padding is under
6px (the Claims thread's CSSOM probe), then hover each one.

A press has three sizes: a control shrinks to `scale(.97)`, a full-width row or
a card to `.99`, and a bare glyph in a target that stays still to `.94`. With
reduced motion it dips to 70% opacity instead. The lint rejects other sizes.

For grouped controls on dark artwork, use `IconButton tone="overlay"`.
Keep the full 44px target with a circular inset highlight and focus ring.
Check both themes in the browser. Move from the background to each control,
across the seam and back out. Check press, keyboard focus and touch as well.
Watch the surrounding pixels and check that targets stay in place.

## Building a page on dev

Use [Blast UI](../../apps/web/src/components/blast-ui/kit/) for controls and
[blast-ui.css](../../apps/web/src/components/blast-ui/blast-ui.css) for the theme.
The app layout mounts `BlastUiRoot`. Keep pages inside that scope, including
portals. Use the [catalog](../../apps/web/src/components/blast-ui/CATALOG.md)
to find existing patterns. Import the specific kit module directly.

| Need | Use |
| --- | --- |
| Action or navigation | `KitButton`, `KitButtonLink` from `kit/KitButton.tsx` |
| Icon action or direction change | `IconButton`, `IconButtonLink`, `FlipButton` from `kit/IconButton.tsx` |
| On/off or inclusion | `kit/Switch.tsx` (use `variant="settings"` for adjacent rows) or `kit/Checkbox.tsx` |
| Text, search or amount | `FieldInput`, `FieldBox` with `FieldBoxInput`, or `AmountField` from `kit/Field.tsx` |
| Multiline, file, select or native radio | `TextArea`, `FileField`, `SelectField`, `RadioField` from `kit/FormFields.tsx` |
| Single choice or tabs | `Seg` or `SegTabs` from `kit/Seg.tsx`, or `kit/UnderlineTabs.tsx` for text tabs like Home |
| Expandable controls | `kit/DisclosureButton.tsx` owns the chevron, including the `rate` variant for quotes |
| Overlays | `KitSheet`, `KitDialog`, `KitPopover`, `KitMenu`, `HoverTip` |
| Quick buys | `QuickBuy` with the matching `form` for desktop, phone rows, cards or posts |

A page supplies content, state and layout. Choose a named variant for the
control's appearance. Add a missing variant inside the kit with an example and
a test covering keyboard access, disabled and pending states. Use `status="busy"`
for an in-flight action or `loading` with a spoken `loadingLabel`. Leave an
incomplete form actionable when its press takes the user to the missing field.
Use the shared decimal input readers for money amounts.

Use role tokens such as `--ink`, `--muted`, `--card`, `--pink-accent`, `--up`,
`--down`, `--board-tint-8` and `--rd-m`. Put new materials and color mixes in
the shared theme. Check light, dark, system and increased contrast. Prefer
existing tints. Keep logo paints and standalone image palettes in
[artwork-colors.ts](../../apps/web/src/components/blast-ui/artwork-colors.ts). Never hand-edit the generated `kit.css`.

Run `npm run lint:ui` at the repository root. The standard `npm run lint`
includes this check. Contributor CI compares the proposed merge to its first
parent. Locally the check compares to the common ancestor with `origin/dev`.
If that ref is missing, the check stops. Fetch `origin/dev` or set
`BLAST_UI_BASE` to an explicit base commit. New source files, including untracked files, start
with zero allowances. In existing files the check compares individual recorded
occurrences. Removing an old use shrinks the baseline on the next merge.
Compatibility controls still serve existing call sites. Do not copy them into
new work. Static checks cover source patterns, so verify computed appearance
and interactions at phone and desktop sizes too.

## Modal focus

A drawer, dialog or docked sheet owns attention from mount through exit.
Use the kit's modal primitives. They attach `focusModal` to the portal and
desaturate the backdrop. A native modal holds the same focus while shown.
Keep financial updates and expiry times live. Skip background feedback with
`behindModal(element)` after recording the latest value so a missed trade
cannot flash on dismissal. CSS loops resume in place. Mark finite playback
clocks with `data-playback-clock` to pause them too. Apply this rule to menus that dim the page,
including the phone Profile menu. Leave popovers without a scrim active.

## Approved direction and provenance

On 2026-10-27 the user approved a site-wide redesign on the proposal canvas
https://claude.ai/artifact/AYvi7UAZ6AFkbVKgPRnGMk. It covers Home, coin and
presale pages, Portfolio, Presales, Create, Profile, Notifications, Settings,
Competitions, Swap, phones and the shared library sheet.

- **Material.**
  - One surface system for both themes, with Apple-calibrated neutrals. Dark:
    ground `#0a0a0d`, card `#121217`, ink `#f5f5f7`, muted `#98989f`. Light:
    ground `#f5f5f7`, card `#fff`, ink `#1d1d1f`, muted `#6e6e73`.
  - **Fade cards** are the default for content on the page (2026-12-12).
    The heading and body share one surface with a soft highlight at the top.
    The fill blends into the page below. Use the same treatment on phones
    and desktop. See [Fade cards](#fade-cards).
  - The top bar is a translucent material.
- **Spacing** is on the 8-point scale (2026-12-09): 4 micro (an icon and its
  label, a track's inset), 8 compact (related controls), 12 inside a component
  (a control's or row's sides), 16 component (card and sheet padding, the phone
  gutter), 24 group, 32 section, 48 layout, 64 page. 1 and 2 stay for hairlines
  and stacked text lines. Controls of 28px and up size on 4 (44 stays the touch
  minimum); icons, marks and dots keep their glyph sizes. Line-heights sit on 4:
  16 for 12px text, 20 for 13–15px. Modules write the steps as rem or
  `--blast-space-1…16` (the number counts 4px steps). `spacing-scale.test.ts`
  checks every Home V2 stylesheet, the generated kit included; the few derived
  values sit in `spacing-ledger.ts` with their reason. The old `--s1…--s7`
  steps remain only for pages outside Home V2.
- **Corners** follow the scale 12/8/6/4 (`--rd-l`, `--rd-m`, `--rd-s`,
  `--rd-xs`), 16 (`--rd-f`) for a sheet's top corners, and a pill or circle for
  round shapes. A corner inside a padded container is the container's corner
  minus the padding, so a 12px popover with a 4px inset holds 8px rows. The old
  `--r-*` roles remain only for pages outside Home V2. Round shapes are only for
  avatars, dots, status chips and the picker and switch pills.
- **Type.** Page titles are 36/650 at -.04em, line-height 40px, in the display
  face (32/650 at 36px on phones), as the System board's type scale draws them;
  the earlier 34px was a drift. Card section titles are 17/650. Hero figures
  use the display face with tabular numerals.

  | Job | Size (px) |
  | --- | --- |
  | Labels, captions, dense rows | 12, 13 |
  | Body and controls | 14, 15, 16 |
  | Section and card titles | 17, 18, 20 |
  | Figures and sheet titles | 22, 24, 28 |
  | Page titles, hero figures | 32, 36, 40, 48 |

  Weights are 400, 500, 550, 600, 650 and 700. Nothing a trader reads is under
  12px. `npm run lint:ui` fails on a new size or weight outside the scale, a
  fluid size's ends included. Three things sit outside it because they are
  pictures, not text: initials in an avatar, the small count of zeros in a
  price, and the 404 and launch artwork. Old values left in the presale and
  trade styles move with the next change to those screens.
- **Colour.**
  - One primary action, in one flat fill: `--action-fill` with `--on-action`
    text (Jose, 2026-11-14: no gradient). It is the palette's accent: Blast
    pink `#c11665` in Blast Original, the first palette a trader sees, and
    blue `#3b55c6` in Daylight. "Pink" in these rules means that accent.
  - Every page root names its palette in `data-applied-palette`, from the
    server's first byte. A root without one shows colours no trader has:
    `theme-roots.test.ts` fails. `/dev/ui` draws Blast Original for dark and
    Daylight for light.
  - Selection is a neutral thumb or fill.
  - The desktop rail uses the accent for its active icon. The helmet, Launch plus
    and Home’s active tab underline carry the brand accent. Account verification
    uses the ink check. The deployer badge uses a mini pink Blast helmet beside
    the coin name or ticker with “Known Deployer” on hover. Write "PnL".
  - Green and red (`--up`, `--down`) mark price moves, PnL, and labeled swap directions in Launch activity. A to-do
    or a missing value is the attention ink (`--warn`); a done action
    ("Successful") is neutral ink, with no glow.
  - Use ink and grey for neutral comparisons. A split's shades go by
    place, not by category (`splitShades`): each visible segment takes the
    next of ink, `--ink-tint-2`, `--ink-tint-1`, `--ink-tint-3`, so dark and
    light alternate and neighbours differ by 3:1 or more in both themes
    (values in `blast-ui.css`). Segments sit 2px apart, and a tiny share
    still shows at least 0.5rem wide (2026-11-14 flows pass).
- **Layout.** Views align to one left content edge on every route.
- **Shell geometry.** Follow `AppShell` and its desktop and phone examples.
  Home defines the shell on every page. Keep the desktop rail fixed at its
  icon width on hover and focus. Give icons accessible names and tooltips.
  Keep a quiet Launch shortcut at the left of the desktop dock. Group the
  SUI rate, available balances and Buy preset on the right, under the wallet.
  Keep the dock at full width from the first frame. Reserve the rate,
  balances and preset with skeletons while they load. Pair the rate with
  the SUI mark. The header balance and Available open Portfolio. Keep both
  clear of the drawer so a repeat click closes it.
  Keep the lightning bolt beside Buy preset. The button opens
  Quick Buy Settings without placing an order. Press it again to dismiss
  the panel and discard any unconfirmed amount.
  Keep notifications by the account. Theme and keyboard shortcuts belong in
  the account menu or guest settings. More holds Send feedback, Docs,
  How Blast works, X and Telegram alongside Vesting and Airdrop.
  Pin the music toggle and the service dot at the foot of the rail.
  On phone Home, keep normal service status in Profile. Show active warnings
  beside the logo and keep their details open through recovery. Keep action
  blockers and retry controls where the user acts. The portfolio value and
  daily change open the wallet. Draw that button the same on every phone page,
  as bare figures with a chevron and no box. Give the market a full-width horizontal row
  below the header that scrolls away as the Home tabs pin.
  History lives in the owner's Profile.
  Reuse Home's header, wallet, profile menu, Swap, Search and Theme picker.
  Use the shared phone navigation below the desktop breakpoint.
  Reserve clearance for the dock below sticky actions and the final row.
  Apply the saved palette before first paint on direct visits and navigation.
  A first visit starts in Blast Original. Respect an explicit device setting.
  A missing page and a failed page keep the shell around them. Only a page
  outside it (documents, share cards, Telegram pairing) uses `PublicPage`,
  which carries the same mark, palette and theme menu. Both messages are
  `EmptyState`'s `page` variant with one primary and one secondary action.
- **Desktop Home keys.** Q, W and E select the three tabs in order (Launches,
  Trending and Theses by default). For signed-in traders, P toggles Portfolio,
  B edits the buy preset and U switches between SUI and USDC. Hide these
  three actions until the wallet is ready.
  A opens the account menu or guest settings. N opens Notifications,
  R opens Leaderboard, O opens More, M toggles music and H opens Service status. L opens Launch,
  S opens Swap and / opens Search. G switches between list and grid,
  D opens Display and ? opens Hotkeys. Respect custom bindings and keep
  shortcuts quiet in menus, dialogs and text fields. Use arrows to move in
  menus, Enter to select and Escape to close.
- **Venues.** A trading venue (Cetus, Bluefin, Aftermath) shows as its
  `DexIdentity` icon, with the name as accessible text, not as a word.
  Where the person picks a venue (a pool picker, a Raise-in choice), the
  name shows beside the icon (2026-11-14 design pass).
- **One concept, one icon, one name.** <a id="one-concept-one-icon-one-name"></a>
  Each wallet or trade concept (Dev, Whale, Sniper, Smart Money, Vested) has one
  glyph, one name and one hue, all drawn from
  `blocks/coin/wallet-concepts.tsx`, with the names and definitions in
  `launchpad/activity/wallet-labels.ts`. Use them unchanged in tags, rows,
  menus, cards and chart markers: bare in the concept's hue, or knocked out of
  a disc in that hue on the chart. Never redraw one, swap in an emoji or image,
  or recolour it by context. Buy and sell show as the arrow badge or the
  bubble's ring in `--coin-chart-up` / `--coin-chart-down`; the hue never
  follows the side. A glyph means one concept only: the crown is a leaderboard
  rank, the pink helmet is Known Deployer, the dashed line is "Your entry".
  Blast's indexer defines each concept and the web follows its labels. A new
  concept starts as a text chip and gets a glyph here once it is live
  (2026-12-18, Jose).
- **Charts.** Use KLineCharts for the coin detail chart. Use the existing
  Lightweight Charts components elsewhere. Preserve chart-specific
  options: line coloured by the move, a soft area fill, faint grid, muted
  tabular axis text. Prices use subscript zeros from four leading zeros
  (`$0.0₄812`, `$0.0₈182`), never e-notation.
- **Presales.**
  - Cards lead with the cover photo. Raise amounts show in the sale's raise
    coin (SUI or USDC), never `$` for a SUI raise.
  - Covers are stored at 3:1 (1536 × 512), so cards show 3:1 (2:1 on phones).
    A live sale's page opens with a band of the cover (5:1, 4:1 on phones), so
    the raise and Commit stay in the first view, and About shows it whole.
    Create recommends 3072 × 1024 px, at least 1536 × 512,
    with logos inside the centre safe area.
- **Page structure** (2026-11-14, TS-5, KA-2):
  - A tab row offers at most three choices. Profile holds positions, trading history and account tools. Claims includes vesting unlocks, holder rewards, creator earnings and launches. The presale catalog is Live · Upcoming ·
    Ended. What you created lives on your profile, and an old `?view=mine`
    link opens it.
  - Your profile is Created · Backed · Activity; someone else's is Backed ·
    Activity. A backed row carries its thesis on one line.
  - A rail destination, your own profile included, has no back bar.
    Every other page under one draws `BackBar` over its title, at one distance on every page.
  - A trader's PnL periods read 1W, 1M and All on a profile and on a wallet page (`PNL_PERIODS`).
  - A page says "nothing" once. On Claims the top line says it and each section shows a muted 0.
  - A popover has one leading action, and its Close is a ghost button
    (Service status: Refresh, then Close).
  - Search that finds people but no coin says "No coins match “term”." above
    the people.
  - A held coin with no coin page is a plain row, not a control that does
    nothing.
- **Profile** links to Invites.

**Blast Mode design history.** On 2026-10-24 the owner approved Blast pink for
actions, selection and focus in the workspace and its sheets. The 2026-10-27
pass set selection to the shared neutral control surface. Its discovery rail
grouped Coins, Presales, Bonding and Posts, and its overlays and stat tiles reused
existing market data. The 2026-11-22 shell change removed the global entry and
its `B` and `F` shortcuts. [Workspace component guidance](#compact-market-workspace)
still applies where feature pages reuse those panels.

## Workflow

1. Name the decision and the three most important facts. Capture the existing state.
2. Find the shared implementation and check all affected callers. Add any
   new variant and examples there. Keep product data and permissions in the feature.
3. Compare the same task at the same size in both themes and verify the
   affected interactions. Report any coverage gaps.

## Grouping and dividers

Start with alignment, type and white space. Keep related fields one component
step apart (`--blast-space-4`, 16px at default text size). Give a new group
24–32px (`--blast-space-6` or `--blast-space-8`). Reserve smaller steps for
details such as a label and its value. Let short screens scroll. Stack columns
when space runs out and keep the last action reachable above fixed navigation.

A trade form is open (Jose, 2026-12-22): what you pay and what you get have no box,
fill or edge. Space and the flip arrow part them, and a 1px line shows under the
figure while it is typed. Quick amounts are words at the end of the dollar line, with
a fill on the picked one only. Each setting is one line: its name, then its choices.
Use `AmountField`, `AmountOutput`, `FlipButton` and `<Presets surface="toolbar">`, or
`TradePanel` on the coin page. An address stays in a `FieldBox`. The sides read
"You pay" (or "You sell") and "You get", the last quick amount is "Max", and every form
ends in the kit's 48px button with `--rd-m` corners.

Keep a disclosure and its fields on the parent surface. Use indentation and
a larger trailing gap to show where it ends. Before adding a card, fill, rule,
inset shadow or pseudo-element, name the change in task it communicates.
Remove it if spacing alone communicates that change. Controls, selected states,
focus rings, validation and boundaries of floating surfaces keep their cues.

Launch uses one fade card. Identity leads into configuration with 32px of space.
One 1px theme hairline starts the financial review, with 24px before costs and
at least 16px before the action. The review owns the line in loading, collapsed
and expanded states. Increase its contrast when requested.

Review both themes at phone and short desktop sizes, with disclosures open and
closed. Check the actual gaps, control focus and scroll clearance. The web
`composition.test.ts` guard flags common structural CSS patterns. Record the
purpose and visual evidence for any new exception in the PR.

## Fade cards

Use [FadeCard.module.css](../../apps/web/src/components/blast-ui/FadeCard.module.css)
for page content cards, including lists. Keep floating menus, sheets and
interactive controls on their own surfaces so they remain distinct from the page.

- Compose `surface` on the kit card. Start at `--card` and reach `--bg` at
  the bottom or 35rem, whichever comes first. The first 3rem hold the title
  colour. Set `--card-heading-height` if the heading has a different height.
  Use `--card-lit` for a soft highlight, with no top rule, side outline,
  inset ring or divider between the heading and the first row.
- Compose `heading` on a positioned title. For sticky titles, set `--card-pin`
  to the sticky offset. When a phone toolbar sits outside the list, place
  `timeline-scope: --fade-card` on their nearest shared parent. A pinned
  title follows its own card's colour in both scroll directions. Keep a
  readable static surface when scroll timelines are unavailable.
- Fade only the background. Preserve text, icons, focus rings, live flashes
  and touch targets. Check short and long lists, both themes, and the top,
  middle and bottom on phone and desktop. The final row must be as legible
  as the first.

## Surface, type and control roles

- Bounded scale (component consistency audit, 2026-10-31): desktop text and spacing keep the board size while columns use extra viewport width. This supersedes desktop proportional growth from 2026-10-27; phone scaling and browser text enlargement remain supported.
  - Lengths are rem, the board's px ÷ 16.
  - The Blast UI root follows the viewport:
    - desktop: `1rem`: 16px at the default browser setting, including 1440, 1728 and 1920px viewports;
    - phones (≤ 760px): `clamp(1rem, 4.1026vw, 1.125rem)`: 16px up to the 390px phone board, then up to 18px.
  - Keep labels at least 12px. Reflow narrow views before shrinking type.
  - px stays only for hairlines (≤ 1.5px), media queries and touch rules: 44px targets, and 16px input text so iOS never zooms.
  - `scripts/shared-patterns.test.mjs` fails on any other px length.
  - Tests that pin a geometry read stylesheets through `#web/test/css-design-px.ts`, which writes rem back as design px.
- Match hierarchy across themes: canvas, contained group, raised interactive
  surface and modal layer remain distinguishable. Use tonal separation and
  whitespace before extra borders or shadows. Dense terminal regions can stay
  unboxed. Reserve translucency for useful layering, avoid stacked weak glass,
  and provide solid/high-contrast alternatives.
- Use the existing shared spacing and radius roles. Align each composition's
  content edge and the title, facts and action edges inside a surface. Margins
  adapt to available space; do not enlarge every row or discard workspace/chart
  capacity merely to imitate a phone mockup.
- Build type hierarchy from size, weight and leading together. Keep body text
  legible, display type brief, large figures deliberate and supporting labels
  readable. Tighten tracking only where the size warrants it; allow text
  enlargement and wrapping without losing essential facts or actions.
- Give primary, supporting and destructive controls distinct roles. Specify
  default, hover, active, selected, focus-visible, disabled and busy states in
  both themes; disabled or unknown is not success. Keep compact visual controls
  reachable by touch and keyboard, with effective 44px coarse-pointer targets
  where required. Hover is additional feedback, never the sole access path.
- Active and selected states must never introduce pink borders, outlines or
  rings. Use tonal fills for selection and neutral `--focus-color` /
  `--workspace-focus` tokens for visible keyboard focus. Brand and status fills
  retain their semantic colors. Choose foreground/background pairs by measured contrast,
  including hover and focus: normal text at least 4.5:1, large text 3:1, and
  required control boundaries/focus indication 3:1 against adjacent colors.
  A reference blue hex does not guarantee readable white button text; darken
  the action fill or choose an appropriate foreground where needed.

### Home hierarchy

Desktop and mobile Home share the Blast UI color roles. Use the same tokens for
page surfaces, text, controls and overlays, including panels rendered in a portal.

Use contrast and weight to show what matters first. Coin names, market caps,
wallet balances and holder counts use primary ink. Use muted ink for supporting
tickers, units, timestamps and utility icons. Use tabular numerals for comparable
financial values and align the columns so a trader can scan them in place.

Blast Original uses a black canvas, white figures and neutral gray
metadata. Use the shared Home surface tokens. Fade each lane from a soft
stage tint into black. Keep a single faint edge around a group and leave
the rows open. Reserve pink for actions, selection and Blast marks. The
rail sits on the canvas. The dock and account controls use opaque matte
surfaces. Keep authored Theses text at 15px with a 24px line height,
preserving the writer’s line breaks and the three-line feed preview.

Use the shared matte toolbar finish in both themes. Search and the List/Grid
track sit slightly inset. Raise the selected segment. Positions and Following
start flat and lift when selected. The shared desktop wallet, portfolio and
matte menu triggers have a low bevel at rest, except on Blast Original. While open they use the same
lit surface as the selected filters. Hover brightens without moving. Press
down briefly, then lift 1.5px on selection with a 140ms ease-out transition.
Keep the contrast change without movement when motion is reduced or off.

Use `LaunchFilterControls` on phone and desktop, `DesktopSearch`, `Seg` and
`IconButton tone="matte"` in the desktop toolbar. Keep the 40px desktop
height, 8px corners and 16px glyphs. Preserve at least 44px touch targets.
Use a neutral focus ring. Group desktop Home tabs on one track with a neutral
selection. On mobile, mark the active tab with a pink underline.
The rail’s Theme row is one toggle with two indicators. Keep the selected
fill clear of the other icon.

### Trading surfaces and live figures

Use the shared shell for the rail, page gutter and account controls. Preserve the
selected tab, filters, visible row and keyboard focus when a trader returns.
Keep one fade per surface, including its sticky heading. The top catches light
and the bottom fades into the page. Avoid an inset outline or seam. Use the
solid fallback when contrast or transparency preferences require it.

Use market ink and tabular digits for neutral amounts. Extra weight can mark a
lane leader. Gains and losses include a sign and use the direction tokens. Keep
flat changes neutral and distinguish unavailable data from zero. Name the time
window, associate age with the trade, and show entry and returns only for an open
position. Allow whole detail groups to wrap.

Use the existing shared feed. Render the latest valid observation promptly
and preserve event order. Update the open candle with real trades in its
interval. Keep flat prices flat and gaps honest. Avoid artificial one-second
ticks, extra polling and per-row subscriptions. Check a fresh trade, a quiet
period and a reconnect. Distinguish observed live behavior from fixture replay.

Keep action targets still during updates. A fresh trade takes priority over a
digit roll, with amber reserved for the largest trade cue. Do not replay old
trades on reconnect. Keep the last observations visible during recovery, mark
delayed data and clear the warning when the subscribed data arrives. Respect
reduced motion without removing the information.

[Reference reviewed in Chrome on 2026-12-07](https://x.com/blast__jose).

## Product hierarchy

Coin summaries present identity, economics, state, then action. Transaction
surfaces expose amount, asset, balance, estimated result, price impact, fees,
slippage, and network before signature. Previews are explanatory.

Loading states name the operation. Empty states offer the next useful action.
Errors explain what happened, what remains safe, and how to recover.

A failed read is never an empty list. When service health says the market
source is late, Home and Bonding show one page-level line ("Lists are late.
Your balances are safe.", with Try again) instead of their empty or
still-loading sections; a section with rows stays, and an empty the person
caused (a search, a filter, their own launches) keeps its own words. A list with no
rows drops the tools that only arrange rows: rows per page, the count, sort,
the Live switch, the pager and unused filters. Controls that can change the
result stay as the way out: the window, an active filter, a search in progress.
A hero figure slot holds the value or nothing; a failure becomes one body-size
line in its place that names the cause (a wallet sync, holdings that could not
load with Try again, or no USD price). The value range switch and chart frame
appear only when some range has a line, or the chosen range is still loading or
failed. On a coin,
Trade is the one primary; Deposit and Withdraw are quiet, and the sheet fits
its content.

## Project-specific constraints

- Keep one content edge across top-level routes. Responsive changes alter the
  composition rather than clipping information.
- Pixel-art assets, where retained, resolve to whole CSS pixels; this does not
  impose pixel-art geometry or typography on product controls.
- Charts use the canvas by default. A dark chart requires a product reason such
  as a user-selected theme or a dense terminal intended for extended use.
- Reserve display type for short emphasis. Keep navigation, transaction
  actions and risk clear. Celebrations must leave the numbers visible.

## Verification

Follow the [repository review policy](../../AGENTS.md#pr-reviews).
Give the independent reviewer the same data, viewport, state and theme before
and after. Include interaction evidence. Compare rows with and without optional
data and badges side by side. Report remaining gaps.

Verify at 320px, 407px, 768px, 1054px, and 1414px. At every width:

- compare content edges on the affected routes, including every top-level view for a site-wide review;
- confirm no document overflow, clipped action or blurred pixel-art assets;
- complete keyboard-only interaction and preserve visible focus;
- confirm reduced motion preserves every state change; test reduced transparency
  and increased contrast independently; and
- confirm financial information remains legible without relying on color,
  motion, sound, or Japanese text.

Record route/state evidence per slice: direct load and navigation, light/dark,
loaded/loading/error/empty after a successful read where implemented, sheets
and menus with focus return, and financial review/submitted/confirmed/refused
distinctions.
Distinguish actual live observations, fixture results, source inspection and
blocked coverage. Alias/redirect entries and parallel rail slots are not extra
screens. An inventory or a few representative captures cannot establish an
all-UI visual PASS; reconcile remaining routes and shared states before closing
that scope. This standard authorizes no live signature, gate removal or data
mutation merely to obtain visual evidence.

## Mandatory interface acceptance rules

Inspect the current Home and the affected components. Preserve the matte lanes,
pink active tab underline, neutral focus and meaningful live feedback.

1. Never use inline expansion to reveal a full address, identifier, exact
   amount, or alternate timestamp. Use a shared inspection overlay.
2. Keep essential information and the primary action visible without disclosure.
   A disabled primary action says why in one line beside it, naming only what
   is missing.
3. Reserve disclosure for meaningful secondary groups, such as contract details
   or longer history. The vesting detail page has no nested accordions. Rarely
   changed form options sit behind one collapsed "Advanced" disclosure that
   names the current values and opens itself on an error inside. A step's
   secondary settings fold into rows (rule 24).
4. Animate retained disclosures deliberately in both directions. Honor reduced
   motion; immediate changes or minimal fades are valid accessibility exceptions.
5. Make information available to keyboard and touch as well as hover.
6. Reuse established tokens and shared components. A page-specific visual system
   requires a concrete need.
7. Keep the primary action visually dominant. Use accent color selectively.
8. Describe actual state plainly. Unknown permission is not confirmed denial;
   a failed check is not a wallet-verification requirement.
9. Keep implementation details outside the primary flow unless they affect a
   user's decision.
10. Preserve exact numeric precision internally. Never round a nonzero balance
    to zero, or count through invented transaction balances.
11. Copy the full underlying value and provide accessible success or failure
    feedback. Keep copy separate from inspection; show a checkmark and “Copied”.
12. UI is complete only after visual checks at desktop and mobile widths,
    keyboard interaction, and reduced motion. Use explicit fixtures for unavailable
    states, and distinguish simulated results from live observations.
13. Separate content sections with tonal groups/cards and whitespace rather than
    decorative divider lines. Reuse established surface and spacing roles; do
    not add a card around every dense chart or table region. Groups are
    spaced twice the gap inside them (MA-2): a step's cards 2rem apart
    around 1rem field gaps, the Review hero 1.5rem from its folds around
    0.75rem inside it, and the swap money sentence at least 16px below the
    field above it.
14. A box has a fill or a border, never both. Rows inside a card are set
    apart by space, not hairlines. No box inside a card where space works:
    figure tiles (a curve's "Starts at / Graduates at", a token split) and a
    fold's body are unboxed text set apart by space, never a filled tile.
15. State each fact once per screen. A card and the summary beside it never
    repeat the same figure; keep it where the decision is made. Readiness
    lists only what is left to do (no meter, no list of done sections: the
    stepper shows those); one to-do per missing thing, however many sections
    need it. A preview card shows at most three numbers (a sale's progress,
    target and price); the rest lives in the summary and the rows. Help lines stay short: a note at most about 16
    words, under 40 explanatory words per phone screen.
16. A money action (Swap, Launch, presale Publish) starts on one press.
    A swap requests its executable quote and submits as soon as it is ready.
    If the quote is below the minimum shown, show the new price and wait for
    a fresh press. Editing or closing before the quote arrives cancels that
    request. One sentence beside the action states the amount, direction and
    worst case in at most 25 words and says which terms lock, where applicable.
    Show "Successful" as soon as the trade confirms and hold it for at least
    4 s before resetting the form. If the executable quote fails, wait for a
    fresh press. An estimate can retry after a service outage
    (`service_unavailable`, `pool_unavailable`) after its Retry-After or
    5 s and says so ("Checking again…").
17. On phones (≤760px) a long form's primary action is sticky: one shared
    class (`cr-sticky-action`) keeps it above the tab bar and in the flow, so
    it never covers the last field. The action row sits after the step's
    cards, on the page background, and the bar is opaque `--bg` from edge to
    edge, so nothing scrolls through around the buttons. Its top edge is the
    sheet button area's fade (1.3125rem, clear to `--bg`), so what scrolls
    under it softens instead of being sliced. At 390 × 844 the last field
    above the bar ends at least 8px above the fade: the folded column's card
    drops its chrome on phones and renders nothing when it would be empty.
18. A disabled primary action keeps its short verb ("Swap", "Publish") and
    says why in one line next to it that names what is missing ("Add a team
    wallet and a treasury wallet to publish.", "Not enough SUI for this
    amount."). This holds in every off state: no amount ("Enter an amount."),
    a failure (its sentence and code), no route, a wallet that did not load
    or is not ready; while a sent trade waits, the button reads its running
    verb ("Swapping…") and the line says what it waits for. Empty optional review rows stay blank. Signed out, the button
    reads "Sign in" and the line still names what is missing. A fee the
    wallet pays goes in the money sentence ("Network fee ≈ 0.002 SUI."),
    never in the button label. Labels carry no "+" or "↑" glyphs ("Add
    recipient", "Upload").
19. Every error shown carries its code (and reference when there is one,
    `docs/errors.md`), as a smaller muted second line under the plain
    sentence: build it with `diagnosticMessage`/`publicErrorMessage` and
    render it with `DiagnosticText` (`.err-code`). Load errors, publish
    errors and sheet errors alike; never a bare sentence. A load error is its
    title plus the code line only (`DiagnosticCode`), never a body that
    repeats the title; a sentence that says more than the title (“Your
    account could not load.”) stays above the code. A failure toast passes `tone: "error"`, so it stays
    until dismissed; info toasts time out. Say what was kept
    exactly once per screen: a paused signing sheet has one muted line under
    its steps ("Your progress is saved."), the error banner says only what
    failed ("Publishing could not finish." plus its code line), and the
    button carries the retry. No flow error says "saved" or a bare "retry";
    only a message shown where no such note is (a toast with the sheet
    closed, the page's off line) says what was kept. The paused sheet has no
    subtitle and its scene no caption (the title, banner and steps say the
    state; words in the scaled scene would fall under 12px). The error, the steps, the
    note and the button show without scrolling at 390x844 and 1280x800.
20. Reserve the incoming rows, cards or chart from the first frame. Show
    their skeleton after 300 ms (`--t4`). Keep loading messages in the
    accessible status. Leave confirmed rows in place during a refresh.
    A successful empty read shows an icon and a short label such as
    “No upcoming presales”. Keep filters and layout controls in place.
    A failed read offers recovery. A waiting button keeps its label and
    names the pending action for screen readers.
21. No placeholder is rendered as data. A required value that is missing,
    loading or failed shows the muted dash `—` (`NO_VALUE`), never a zero, a
    sample ticker ("Ticker") or filler text in data styling. Home's list rows
    are the one exception: their figure column stays empty and the label says
    why (see "Missing optional metrics").
22. One Edit path: the stepper. Review and summary screens list terms without
    per-group Edit links; the person goes back through the stepper.
23. One dash glyph: the em dash `—` (`NO_VALUE` in `@blast/core/web/format.ts`)
    for every missing value.
24. Secondary settings fold into rows that show their value. A step keeps its
    main card open; each secondary card becomes one plain row in a single card
    (no border or fill of its own, spaced rows, at least 44 px tall, a
    visible focus ring), its label at most six words and its value short enough
    for one line at 390 px ("Buyer vesting · 6 mo, 1-mo cliff", "Who can join ·
    Anyone, 30,000 max"). Pressing the row opens it in place (`FoldList`, `FoldSection`,
    `useFold`). Defaults and validation do not change: a row with a shown
    error, or one a fix sends the person to, opens itself. No new steps.
    Review folds the same way (owner ruling, 2026-11-14): each group (Coin,
    Curve, Splits, Fees …) is one row with a short value ("Splits · Buyers
    45%, pool 30%", `ReviewFold`), and the wallet's signatures are its last
    row ("Signatures · 3 in your wallet", `SignaturesFold`). Review never
    opens a group by itself, so it fits one 390x844 screen: a group with a
    missing or wrong value names it in its row in the attention ink
    (`--warn`, 6.11:1 light, 11.17:1 dark; "Splits · Team wallet missing"),
    and a press opens it. The first buy is a Review row too ("First buy ·
    100 SUI", or "None"): a press opens its input, and an amount over the
    balance or under the minimum is named in the row in the attention ink.
    No estimate line repeats the money sentence, which is the one place that
    says what you pay and get. The money sentence above the button is never
    folded. The name and ticker
    are the hero, not a row as well. No review row holds more than three
    numbers, the creator's share first. A value cell is a flex box, so its
    whole value is one inline run: a ticker sits one space after its amount.
25. A ticker is one shared class (`.ticker` in `blast-ui.css`): it stays whole when it fits
    its line and breaks anywhere only when it cannot. It is never clipped, cut
    to an ellipsis or pushed past its card. `Ticker` renders one; `TickerText`
    sets each ticker inside a sentence (the money sentences), whose box takes
    `min-width: 0`. Home list rows are the exception. On desktop keep every row at 4.5rem with
    one line for ticker and controls and one for figures. Shrink the chart first,
    fold grouped links into More, then ellipsize an oversized ticker. Keep its
    full text on hover and in the row link’s accessible name. On phones (Jose, 2026-12-10: a coin
    carrying a lot of data must not break the row): its name line is held to two
    lines and a long ticker clamps with an ellipsis there, because the only other
    way to fit it is to grow that one row past its neighbours. The whole ticker
    stays in the accessible name and on the coin page. Write it as `$PIP` in every flow
    ("Create $PIP", "Publish $MRDN"), and a signing step reads the same in the review list and the signing sheet (one label source per flow). A money amount is never cut either: its
    type scales to the width available in the swap field (`AmountFit`). An amount and its unit
    or ticker never wrap apart: a no-break space joins them ("9.5M PIP",
    "100 SUI"); a long ticker still breaks inside itself.
26. Owner exceptions (owner rulings, 2026-11-14), kept as they are and not
    judged against the restraint rules above (frame-only rules): the presale publish 3D scene
    (`CreateLaunchScene`) and its rocket celebration, at its current
    length; the Back buttons in the step flows (audit finding TS-7 is
    accepted). Review groups folding into rows is also an owner ruling (rule 24).
27. A fee or token share reads as set, never rounded to a different number:
    Blast's 2.5% shows 2.5%, not 3% (`pct`, `pctText`). Whole-percent
    rounding (`share`) is only for figures the curve projects.
28. A disabled primary button's words are often the only reason it is off,
    so they meet 4.5:1: `--muted` on `--track` (4.77:1 light, 5.85:1 dark),
    never `--faint` (2.18:1, 2.81:1). Text that refreshes in place (a rate
    being asked again) stays `--muted` too. A switch's off track carries a
    `--muted` edge so it reaches 3:1 against the card.
29. In a step list (signing and publishing sheets) the current step's icon
    is ink with the page colour inside and no edge, never pink; done steps
    are the chip fill with a check. An open sheet is never idle: before the
    first step reports, it says "Opening your wallet…" and marks step 1 in
    progress. Copy uses full stops, never exclamation marks, and curly
    apostrophes (’) in every user-facing string.

For vesting, show identity, current status, available balance, beneficiary, and
claim together. Claimed, total allocation, and locked are secondary metrics.
Fully unlocked does not mean fully claimed. Keep cancellation configuration,
wallet authority, schedule eligibility, loading, unknown, and failures separate.
Keep timing, next releases, current cancellation permissions and authorized
management actions visible without opening technical metadata. Ordinary dates
are plain semantic text; reserve inspection for genuinely omitted precision.
Never infer authority from a recipient address. Show exact amounts in transaction
review, preserve the signing checks, and use visibly labelled UTC unless an app
timezone setting exists. Completion dates are text, not dropdowns.

BLAST motion defaults use `--t1` (120 ms), `--t2` (200 ms), `--t3` (280 ms), `--t4`
(300 ms) and `--ease-std` (the strong ease-out; `--ease-io` for on-screen movement,
`--ease-drawer` for sheets and sidebars; script reads the same values from
`blast-ui/motion-tokens.ts`): roughly 120–180 ms for feedback and 180–240 ms for
secondary disclosures, and 300 ms at most for UI motion. Keep
frequent keyboard actions immediate, transitions interruptible and input usable;
no decorative bounce/counting through financial values. These timings and the
single-value disclosure ban are product decisions.

Money figures update in place, instantly (owner, 2026-10-28).

### Apple guidance and BLAST decisions

Apple's [layout](https://developer.apple.com/design/human-interface-guidelines/layout),
[motion](https://developer.apple.com/design/human-interface-guidelines/motion),
[disclosure controls](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls),
and [accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)
guidance informs hierarchy, consistency, purposeful feedback, adaptable layouts,
and accessible interaction. Apple supports progressive disclosure for relevant
secondary content. The stricter acceptance rules above are BLAST requirements;
the approved image above now supplies the visual direction. Apple/Emil guidance
does not override financial truth, accessibility or the existing lifecycle rules.

## Shared controls across the website

### Page-level parts (2026-10-27)

Every route composes these from `apps/web/src/components/blast-ui` and never
hand-rolls them.

- **Segmented controls** use `Seg` for one choice and `SegTabs` for panels.
  Keep `SegmentedLinks` for URL navigation and `Segmented` for existing content-sized rows.
  - All share the opaque `--seg-track` surface, a single 1px `--seg-edge` and a solid `--thumb` selection. The raised gradient and shadow treatment is retired, including on glass. Keep a distinct keyboard focus ring.
  - Use visible labels for stages and periods. Home's List and Grid icons each need an accessible name and a tooltip.
  - Keep the existing button and link behavior in compatibility rows.
  - `tabs` gives a tablist with roving focus and arrow keys.
  - Links carry `aria-current`, so the URL stays the source of truth.
  - Segments are 32px with 16px sides and 13/600 text, sized to their labels (`sm`: 28px, 12px sides). `stretch` fills the container with equal segments while the labels fit; a tighter row sizes segments to their labels, then scrolls sideways.
  - Icon segments keep a 16px glyph.
- **`EmptyState`**: empty, not-found and couldn't-load messages.
  - Contents: a short title (no trailing period), at most one sentence and at
    most one action.
  - Use `framed` when nothing else frames it, and `role="alert"` for failures.
  - Show it only after a read confirms nothing exists.
- **`Pager`**: pagination.
  - Previous, page numbers (when the total is known) or "Page N" (cursor
    `hasMore`), then Next.
  - It renders nothing for a single page unless `alwaysShow`. A page is a button, never a link.
- **Fields.** `TextField` and `FieldGroup` draw the edge and the focus ring
  inside the field. A prefix, an icon, a suffix or a Max button sits in the
  same frame, so focus and errors never detach from the edge. `FieldGroup size`:
  `md` 40 with 12px sides (search) or `lg` 44 with 12px corners and 14px sides
  (forms); without a size the frame follows its input.
- **Chevron meaning.** Up/down opens or closes content, including menus
  and pickers. Left/right navigates to another destination or steps through
  items. A focus jump, scroll, retry or reset needs only its action label.
  For missing fields, lead with an amber `AlertCircleIcon` and name the fix
  (“Add logo”). Tapping it focuses the first problem. Keep read-only status
  free of chevrons and show price movement with signed values.
- **Dropdown triggers.** Menus, selects, coin pickers and disclosures use
  `DisclosureButton` or `SelectField`. The 16px chevron is built in and turns
  when open; features never draw their own arrow.
- **`ButtonLink`**: a navigation that looks like an action ("All presales",
  "View coin"). It has Button's variants, sizes and states with link semantics,
  and replaces hand-styled `.btn` links.
- **`kit/Checkbox.tsx` and `kit/Switch.tsx`.** Checked is pink with a white
  check or knob, from the 2026-12-02 boards. Features never restyle a native
  checkbox with `accent-color`. The whole label is the 44px target. `Switch`
  is 56 × 32 in sheets and popovers and 44 × 26 (`size="sm"`) in the bottom bar.

ESLint `blast-ui/shared-patterns` enforces these for production TSX:
- no raw `.seg` or `.empty` markup, and no hand-built `role="tablist"`, outside the primitives;
- no hand-drawn chevron path inside a trigger;
- no `SegThumb` import outside blast-ui.

`scripts/shared-patterns.test.mjs` enforces the CSS side:
- keep selection fills and focus neutral. Use the shared Home tab indicator for its pink underline.
- no corner radius outside the roles and the boards' radius scale.

Both use per-file ledgers that may only shrink.

On 2026-10-26 the user requested Blast colors for the shared controls across the
website. This supersedes blue defaults for these shared components; financial
success/error colors keep their meaning.

The following compatibility APIs describe existing callers. Build new controls with the [kit](#building-a-page-on-dev) in `apps/web/src/components/blast-ui`.
This applies to every route, sheet and popup. Existing feature adapters calculate
permissions, pending state and business facts; primitives receive presentation
props and callbacks. Generic controls do not import queries, wallets, transaction
logic or feature components. The architecture evidence and migration order are in
[Uniswap frontend patterns](UNISWAP-FRONTEND-PATTERNS.md).

```tsx
import { Button, IconButton, DisclosureButton } from "#web/components/blast-ui/Button.tsx";
import { Checkbox } from "#web/components/blast-ui/kit/Checkbox.tsx";
import { FieldGroup, TextField } from "#web/components/blast-ui/TextField.tsx";

<Button variant="primary" size="lg" disabled={!canSubmit}
  loading={busy} loadingLabel="Buying coin" onClick={review}>Buy</Button>
<IconButton aria-label="Close portfolio" onClick={close}><CloseIcon /></IconButton>
<Checkbox checked={shown} onCheckedChange={changeShown}>Show trades</Checkbox>
<FieldGroup><span aria-hidden="true">$</span>
  <TextField aria-label="Amount" inputMode="decimal" value={amount} onInput={editAmount} />
  <Button size="xs" onClick={useMax}>Max</Button>
</FieldGroup>
```

- Button variants: primary, positive, secondary, ghost, danger, ink, segment, nav, picker. Positive
  is the semantic green trade action, with theme-specific contrast tokens. Ink is the
  owner-approved emphasis that is not the context's action ("Continue with X"). Segment is for
  controls inside a shared track; existing tab keyboard/ARIA behavior stays in
  its feature or headless adapter. Nav is a rail row (42px, 12px padding and gap, 11px
  corners; `size="lg"` is the 50px avatar row, the coin sheet's coin row). Picker is the coin picker pill.
- Sizes: sm 32 (9px corners), md 40 (10px), lg 52 (14px) and chip 36; xs 28 (7px)
  stays for compact controls. Chip is the top bar's: 12px sides, 10px corners, 13px
  text and an 18px icon glyph; a primary chip has 16px sides. Coarse-pointer targets
  grow to 44 (lg 52).
- Coin marks use the shared artwork selected by coin type. Keep a stable square slot and
  preserve the artwork's aspect ratio. A standalone brand glyph sits directly on the surface.
  A coin logo that includes its own disc keeps that disc. Colour behind a letter belongs to
  the loading or missing-art fallback.
- Geometry and state styling live in `Controls.module.css`: attached focus
  outlines (zero gap), field-group focus, icon insets, radii, disabled/busy activation,
  pointer targets and reduced-motion/forced-colors handling. Icon-only actions use
  IconButton: a 16px glyph (18px at chip) centred in a square of the control height
  (44px on coarse pointers), with protected inset space. Labelled controls use shared horizontal padding. Layout classes
  may place or stretch controls; they must not redefine those invariants.
  Add a shared variant when a repeated visual need is missing.
- Expandable chevron controls use `DisclosureButton`, including Base UI render adapters.
  Use `iconOnly` with an accessible name for a standalone chevron; the default
  40px target contains a centered 16px glyph (44px on coarse pointers). Labelled
  controls accept children and an optional `leadingIcon`, and share normal Button sizes. Native `aria-expanded`
  owns direction. Features must not supply or rotate another chevron or resize
  its glyph. Browser geometry assertions verify the inset; the workspace lint
  guard rejects imported chevrons inside expandable controls throughout the website, including aliases and nested labels.
  Native `<details>` uses `DisclosureSummary` to retain browser keyboard and toggle behavior: a full row
  for a section, `inline` for a quiet line among text. The lint rejects a bare `<summary>`, which brings
  the browser's own triangle.
  Coin rail names use shared Buttons with action-specific accessible labels;
  recorded buyers use overlapping avatars beside the price. Do not repeat
  Open/Show captions or a separate plus column.
- `SelectField` keeps a native select inside a shared frame: a 16px decorative
  chevron with a 12px end inset and 36px reserved text padding. Its `className`
  places the outer frame; native props, IDs, refs, names and event handlers stay
  on the select. Features must not add an arrow, reset appearance or use a raw select.
- TextArea and SelectField retain native semantics. Inputs keep precision,
  validation IDs and refs. IconButton requires an accessible name. Buttons
  default to `type="button"`; forms opt into submit explicitly. Busy buttons
  retain their label width, announce the operation and block activation.
- Native disabled is the default. `focusableDisabled` is an explicit exception
  for an unavailable action needing a keyboard-accessible explanation; it still
  blocks click, Enter and Space. Keep financial guards in the feature as well.
- Compose Base UI triggers/closes with `render={<Button ... />}` (or IconButton)
  so the library owns popup behavior while our primitive owns its presentation.
  Put labels inside the rendered control (never `children={null}` with a label
  on the outer trigger); this preserves Base UI render composition.
  Pass existing refs, handlers and ARIA through; do not replace library menus
  with hand-built focus management.
- Shared controls consume semantic `--action`, `--action-press`, `--on-action`,
  `--focus-color`, `--control-surface` and `--control-hover` tokens. The web
  defaults use Blast pink in both themes, per the user’s 2026-10-26 direction;
  Workspace panels and sheets share the same tokens. Keep primitives
  independent of feature code.

ESLint enforces this for all production TSX under `apps/web/src`.
`scripts/eslint/shared-controls-legacy.json` records remaining native-control
ceilings per file; it is a migration ledger, not permission to add alternatives.
It may only shrink. New files and the migrated workspace have zero allowance.
The React Grid Layout resize adapter is a documented native exception because
its hit geometry and ref contract belong to the library. Chart activity markers
use shared Buttons and Facepile avatars; only their chart coordinates and small
direction/type badges are feature-specific. Existing menu items keep their headless-library
semantics. New exceptions require a concrete reason and a narrow reviewed rule.

Temporary `!important` protection in the control stylesheet prevents legacy page
selectors from detaching focus or changing corners during migration. Remove
competing feature styles as each surface migrates; reduce that specificity only
after browser verification proves the same contract. Do not grow the overrides.
The test-only `/controls-proof` fixture covers the shared states outside Blast
mode; real feature flows still require route/state browser verification. The
legacy inventory is not evidence that every existing screen has been migrated.

Chart activity appears inside the price plot. Identify people with existing
avatars, group overlapping events with a count, and preserve every event in the
details popover. Distinguish confirmed buys/sells from authored calls/theses;
show actual post text and its canonical link. Trade timestamps may align with
the observed chart line but must never claim an execution price that the feed
does not provide. Keep time-only markers in chart gaps, and put coverage and
recovery notices outside marker hit targets. Qualify the trade window explicitly
so it does not imply the same coverage for posts. Omit routine success captions;
show a status only when it changes what the user can do or trust.

### Shared control material and hierarchy

Use [Home hierarchy](#home-hierarchy) for ordinary controls. Use the kit’s
raised variant only where an action needs emphasis. Keep one selected thumb
and distinct keyboard focus. Use shared radius tokens.

Shared sheet headings use the body UI family at 22px/1.3 with 650 weight,
24px content-group spacing, and the shared secondary close control. Brand
display type remains for identity and prominent product figures. Use tonal
groups for quick-trade holdings and keep each holding’s amounts, PnL and actions
adjacent. Align PnL labels, amounts and percentages in consistent columns with
tabular numerals; use shared primary Buy and secondary Sell buttons. Default
field boundaries must reach 3:1 against their adjoining surfaces before focus. An open
amount has none by design: its label and figure mark it, and its line draws at rest
under increased contrast.
Do not copy reference-specific payment interactions or replace Blast
corners with pills. Contrast, disabled/busy behavior, keyboard focus and
financial precision take precedence over surface effects. Increased contrast
strengthens control boundaries independently of reduced motion/transparency.

Opened surfaces and floating navigation
use the kit's thick glass material. Menus, popovers (Quick buy and Sound
included), dialogs (Swap included) and the phone tab bar share the same
neutral tint, lit edge and elevation. Keep the existing layout for each role.
The desktop rail is the exception: it is a flush strip on the page background
with a stable width on every page. The phone tab bars keep the thick fill and
edge with the thin 24px blur, since they sit over a scrolling list. The
material turns opaque, with no blur, under increased contrast or reduced
transparency.

Inside glass, a fill one step up from the surface (a highlighted or selected
row, a tile, a hairline) is a tint of ink, not a fixed grey, so it stays visible
on whatever shows through. A sticky footer or fade inside glass paints
`--glass-solid`, the opaque colour that matches the glass (the card in light; in
dark, the glass's composite over the page, #212126), never `--card` or `--bg`. A
selected row inside glass takes an ink tint (`--track`). Faint text on glass
reads `--glass-faint`, about 3.7:1 on the dark glass. The legacy `Sheet` keeps
an opaque card fill with the glass edge: its content and sticky action bars are
drawn on the card, and the scrim behind it already blurs the page.

### Compact market workspace

Focus mode places discovery in a collapsible left rail on desktop; phones use
the shared market sheet. Expansion is a workspace preference, independent of
panel visibility. Desktop market selection keeps the rail open. Search and
filters reuse the shared market browser; do not duplicate discovery beneath
the chart. Trades, Holders and Posts belong to the selected market's lower
context. Presale allocation remains inside that presale, even when optional
context is hidden.

Discovery keeps the coin selector, contract inspection/copy and notable-holder
control in one identity group. Contract tools remain independent of selection;
they do not become an indented footer. Freshness remains available in the refresh
control; preserve delayed/error/partial-price indicators without adding
explanatory rows to the list. Dense trades keep trader, side, value and
time on one row where they fit; compact relationship badges preserve name space.
Project socials belong beside the market title, outside the trade form.

Desktop panels share one bottom-right React Grid Layout resize grip. Reveal it
on fine-pointer panel hover or keyboard focus. Stacked chart/activity panels use
a bottom grip; touch reveals resizing in Edit layout, while the trade form keeps
its natural height. Do not add resize axes to compensate for surrounding spacing.


### Trade ticket composition

Keep the position summary, amount entry and quote/action as distinct groups.
Labels use quiet 12px regular text; token balances use 13px medium, holding
value 28px semibold and unrealized PnL 20px semibold with its sign and percentage.
Currency and token symbols remain explicit. These are ticket-specific roles,
not changes to shared control typography across the site.

Let the desktop form fill its resized card. Center the amount-entry group in
available space between the side selector and quote, with the action near the
bottom content inset. Flexible margins collapse when space is tight; mobile
keeps natural height and short desktop cards scroll. Preserve quote details
before submission in both visual and keyboard order. Empty feedback must not
reserve a footer gap; actual warnings and errors retain their space.

### Missing optional metrics

Omit unavailable optional figures together with their labels, including PnL,
USD valuations, performance, ranks and market statistics. Do not replace them
with “Unavailable”, a dash, or explanatory filler. (A required value that is
missing shows the muted `—`; see acceptance rule 21.) Home’s market cap and change
are required comparison figures in rows and grid cards. Keep their places and
explain a missing reading: a grid card shows the muted `—` with its reason; a
list row leaves the reserved column empty and speaks the reason in its label,
because a dash in a list's number column reads as a broken board (Home audit,
2026-12-08). A list row's gray detail line also omits zero counts (0 holders,
0 DEX, 0 sells, `$0`), and its spoken label omits the same zeros; a buys and
sells pair is spoken whole when either side is above zero. Preserve
confirmed zero elsewhere, exact-value inspection,
private-value masks, loading skeletons and actionable errors with retries. A
displayed partial valuation must identify itself as a priced subtotal and
disclose excluded assets. Required transaction terms, pricing prerequisites and
risk disclosures must remain explicit.

### Coin pages

Give price and candles the first read. Keep the plot on the page background,
with no decorative panel behind it. Use 32–36px for the desktop market
figure, 24px for identity, 16–18px for headings, 14–16px for tabular figures,
15–16px for posts and 12–13px for secondary context. Use the existing ink,
direction, focus and radius tokens. Keep amounts with their units and expose
full precision through inspection.

Use a 4px gap for an icon and label, 8px between related controls, 12px for
compact padding and 16px for standard padding. Use 24px between groups and
32px for major breaks. Establish hierarchy with space, type and alignment.
Reserve dividers and nested surfaces for functional boundaries such as a
sticky header over scrolling rows. A short list ends at its last row.
Long lists scroll within the panel and keep the tab strip in place. Reserve
32px for desktop inline copy actions and 44px for touch. Keep feedback in
the original icon slot and respect reduced motion.

Keep chart annotations subordinate to prices. Thin the labels before
occluding a candle. A cluster represents people or coincident fills.
Keep distinct prices at their exact levels and explain each cohort's
sample in the guide. Never infer a live connection from a cached trade.
