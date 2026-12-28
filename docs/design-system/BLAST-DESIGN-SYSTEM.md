# Blast interface guide

The one standard for the web app. It says what Blast should feel like, what is
settled, which part to use and how to check the result. The code is the source
for exact values: this guide names the token or the part, and `npm run lint:ui`
fails when a name here is gone from the code.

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

The [kit catalog](../../apps/web/src/components/blast-ui/CATALOG.md) shows the parts
and [the catalog review](UI-CATALOG.md) describes the checks. Dated boards, proposals
and comparisons record how we got here; they do not overrule this guide. When a
decision changes, change it here and delete the old words from the skills.

## What is settled

Jose decided these. Change one only with a new word from Jose, and replace the row.

| Ruling | Date |
| --- | --- |
| One shell on every page: Home's header, rail, phone tabs and portfolio drawer | 2026-12-11 |
| The main button is one flat fill, never a gradient | 2026-11-14 |
| Menus, popovers, dialogs and sheets share one thick glass, opaque under increased contrast or reduced transparency | 2026-12-08 |
| No coloured band along the edge of a card, tag or panel | 2026-11-28 |
| Nothing moves or changes size while something loads, waits or updates | 2026-11-28 |
| Money figures change in place, at once: no counting up | 2026-10-28 |
| If the screen already says it, do not write it: no "Goal", no "2d ago" in a list sorted by time | 2026-11-27 |
| Where an icon can stand for a word, use the icon, alone or beside the word. A coin shows its logo | 2026-11-27 |
| No loose small print under a section. Give the fact a place in a part, or cut it | 2026-11-24 |
| Nothing happening shows nothing, never "No activity". Losses, failed actions and late data still show plainly | 2026-11-28 |
| On a phone, a row, card or sheet names a coin once | 2026-12-08 |
| A graduated coin has no progress ring | 2026-12-04 |
| A funded presale that ended is a coin: same row, same figures | 2026-11-28 |
| A coin page looks the same for everyone. The creator's tools are one panel at the bottom | 2026-11-28 |
| Quick amounts are the trader's own three percents (25%, 50% and 75% until they edit them) and Max of what you pay with | 2026-12-23 |
| On a phone, a screen's only list or form sits straight on the page with no card behind it | 2026-12-22 |
| Phone controls match on every page and theme: filters, switches, quiet buttons, Swap's fields, the lane pill and the tab bar share one fill, `--home-control`, and one chosen fill, `--home-control-on` | 2026-12-22 |
| A phone page has one side margin, `--page-gutter`, 16px (12px under 375px): the header, the strip, the lane pill, the tab bar, the coin page's cards, tabs and Buy start on it and only the chart bleeds past it. A sheet's words start where its title and button start | 2026-12-22 |
| A trade form is open: no box around what you pay or what you get ([below](#trade-ticket-composition)) | 2026-12-22 |
| The pink helmet means launched on Blast, the check means verified, the bolt means buy | 2026-12-09 |
| The coin chart shows people, not wallet types | 2026-11-25 |
| Each wallet concept has one glyph, one name and one hue ([below](#one-concept-one-icon-one-name)) | 2026-12-18 |
| Deposit, Withdraw and Bridge open as pages inside the portfolio drawer | 2026-12-09 |
| Tabs, sort and filters come back as the trader left them, on every device they sign in to. The address bar always wins | 2026-12-04 |
| Home fills the window up to 2560px, then stays centred | 2026-12-11 |
| A row's hover fill stays 12px clear of what is inside it | 2026-12-17 |
| The presale publish scene, its rocket and the Back buttons in step flows stay as they are | 2026-11-14 |

Everything else here is how we build today. Improve it in a pull request that shows the
same screen before and after, and update this guide in the same change. A new look for
the logo, the accent, the typeface or the shell is a ruling: ask first.

## Building a page on dev

Use [Blast UI](../../apps/web/src/components/blast-ui/kit/) for controls and
[blast-ui.css](../../apps/web/src/components/blast-ui/blast-ui.css) for the theme.
The app layout mounts `BlastUiRoot`. Keep pages inside that scope, including
portals. Use the [catalog](../../apps/web/src/components/blast-ui/CATALOG.md)
to find existing patterns. Import the specific kit module directly.

| Need | Use |
| --- | --- |
| Action or navigation | `KitButton`, `KitButtonLink` from `kit/KitButton.tsx`. `KitReloadLink` loads a page the server could not read again |
| A form that builds a transaction | `TransactionForm` from `kit/TransactionForm.tsx`: every place is a prop ([rule 30](#transaction-form)). `FactRows` shows the same rows alone, in a review or a receipt |
| The main button of any other form or sheet | `MainAction` from `kit/MainAction.tsx` ([rule 18](#main-button)) |
| An icon | `blast-ui/Icons.tsx` ([one picture per meaning](#one-icon-set)) |
| Icon action or direction change | `IconButton`, `IconButtonLink`, `FlipButton` from `kit/IconButton.tsx` |
| On/off or inclusion | `kit/Switch.tsx` or `kit/Checkbox.tsx` |
| Text, search or amount | `FieldInput`, `FieldBox` with `FieldBoxInput`, or `AmountField` from `kit/Field.tsx` |
| Multiline, file, select or native radio | `TextArea`, `FileField`, `SelectField`, `RadioField` from `kit/FormFields.tsx` |
| Single choice or tabs | `Seg` or `SegTabs` from `kit/Seg.tsx`, or `kit/UnderlineTabs.tsx` for text tabs like Home |
| Expandable controls | `DisclosureButton`, `DisclosureSummary` from `kit/DisclosureButton.tsx`. They own the chevron, a quote's rate line included |
| A window (a sheet on a phone, a dialog on a desktop) | `KitWindow` |
| Other overlays | `KitSheet`, `KitDialog`, `KitPopover`, `KitMenu`, `HoverTip` |
| Quick buys | `QuickBuy` with the matching `form` for desktop, phone rows, cards or posts |

### One part for each job

There is one version of each part, and every page takes it from here (Jose, 2026-12-25). When none fits, change
the part for everyone instead of making a second one. `node scripts/ui-kit-report.mjs` counts, page by page, what
is not from the kit yet.

| Part | It is for | Not for, and what to use there |
| --- | --- | --- |
| `KitButton` | One action in words. While it works, `loading` puts the ring where the words stood | Going to a page: `KitButtonLink`. The one main action of a form: `MainAction`, which keeps its words beside the ring because they say what is happening |
| `BoardAction` with `surface="plain"` | A press on something that has its own look: a row, a card, a picture | Anything that should look like a button: `KitButton` |
| `IconButton` | An action its icon says without words | Copying: `CopyControl` |
| `Spinner` | A control that is working | A list or page still loading: `SkeletonRows`, or `pending` on a `DataList` |
| `CopyControl` | The small copy sign after a name or address | A copy with a word on it: `CopyButton`. An address that is pressed itself: `CopyAddress` |
| `Checkbox` | Ticking what to include. The whole line is pressed | Something that turns on at once: `Switch`. One out of a few: `Seg` |
| `UnderlineTabs` | The sections of a page | A choice that changes what one list or form shows: `Seg` |
| `EmptyState` | A read that worked and found nothing, or one that failed, with the next step. `row` is its one line beside other rows | While loading: `SkeletonRows`. A line on a page that has content: `Notice` |
| `Notice` | Losing money, not being able to undo, getting stuck, or how that ended. One short sentence, always with its icon | An outcome that needs no place on the page: a toast. Detail: `KitPopover` |
| `AvatarBall`, `Avatar` | A person. Without a picture, their first letter on a tint | A coin: `CoinMark` |
| `KitWindow` | A window: a sheet on a phone, a dialog on a computer | A short note: `KitPopover`. A list of actions: `KitMenu` |

A page supplies content, state and layout. Choose a named variant for the
control's appearance. Add a missing variant inside the kit with a test covering
keyboard access, disabled and pending states; only a new shared component needs an
example ([catalog rules](UI-CATALOG.md)). Use `loading` with a spoken
`loadingLabel` for an action in flight. Leave an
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
It also fails on a file no page opens, a class or token nothing reads, and a part this
guide names that is gone. Static checks cover source patterns, so verify computed
appearance and interactions at phone and desktop sizes too.

### Older controls

Two generations of controls are still in use. The older one lives beside the kit in
`blast-ui/` and only serves screens that have not moved. Never import it in new work;
when you change a screen that uses it, move that screen to the kit.

| Older | Use |
| --- | --- |
| `TextField`, `FieldGroup` from `blast-ui/TextField.tsx` | `FieldInput`, `FieldBox`, which draw the same box |
| `blast-ui/Sheet.tsx` | `KitWindow` |
| `blast-ui/Popover.tsx` | `KitPopover` |

A control keeps these behaviours in both generations: a native button that defaults to
`type="button"`; a name on every icon-only action; a busy button that keeps its label
width, says what it waits for and blocks a second press; native `disabled`, or, when the
reason has to be reachable by keyboard, `aria-disabled` (`onUnavailablePress` answers the
press). A disabled look guards nothing: the feature's own code refuses a trade, claim or
signature that is not allowed. Controls import no
query, wallet or transaction code. Compose Base UI parts with `render={<KitButton … />}`,
with the label inside the rendered control. ESLint refuses a hand-made control in
`apps/web/src`; the counts in `scripts/eslint/shared-controls-legacy.json` may only shrink.

## Foundations

The site-wide redesign was approved on 2026-10-27 on
[this canvas](https://claude.ai/artifact/AYvi7UAZ6AFkbVKgPRnGMk); the values below are
where it stands now.

- **Material.**
  - One surface system for every palette: ground, card, ink and muted. A new
    visitor gets Blast Original (`#000`, `#0f0f0f`, `#fff`, `#a0a0a0`). Sui Coins
    (`#f8f9fd`, `#fff`, `#1b1b1f`, `#5e5e62`), our first website, is the first light one (Jose, 2026-12-22), and the Theme
    picker offers the rest (`HOME_PALETTES`).
  - **Fade cards** are the default for content on the page (2026-12-12).
    The heading and body share one surface with a soft highlight at the top.
    The fill blends into the page below. Use the same treatment on phones
    and desktop, except for a phone screen's only list or form. See [Fade cards](#fade-cards).
  - The top bar is a translucent material.
- **Spacing** is on the 8-point scale (2026-12-09): 4 micro (an icon and its
  label, a track's inset), 8 compact (related controls), 12 inside a component
  (a control's or row's sides), 16 component (card and sheet padding, the phone
  gutter), 24 group, 32 section, 48 layout, 64 page. 1 and 2 stay for hairlines
  and stacked text lines. Controls of 28px and up size on 4 (44 stays the touch
  minimum); icons, marks and dots keep their glyph sizes. Line-heights sit on 4:
  16 for 12px text, 20 for 13–15px. Modules write the steps as rem, or up to
  32px as `--blast-space-1`, `-2`, `-3`, `-4`, `-6` and `-8` (the number counts 4px steps). `spacing-scale.test.ts`
  checks every stylesheet, the generated kit included (2026-12-28); the few derived
  values sit in `spacing-ledger.ts` with their reason. `spacing-legacy.json` counts what is
  left on the charts, Portfolio and the publish scene, and may only shrink.
  - A page, its title, its section names and its first card start on one line. A section
    name has no indent of its own.
  - A card holds its content 16 from its edge; a form that is the page (Launch, a presale) and
    a coin page's side column 24 on a computer. Cards on one page stand 16 apart, groups 24.
  - Text under a row's name starts where the name starts: write the indent as the picture plus
    the gap, `calc(2.5rem + .75rem)`, never as one measured number.
  - What fades under a sticky button fades over 24.
- **Corners** follow the scale 12/8/6/4 (`--rd-l`, `--rd-m`, `--rd-s`,
  `--rd-xs`), 16 (`--rd-f`) for a phone sheet, and a pill or circle for
  round shapes. A corner inside a padded container is the container's corner
  minus the padding, so a 12px popover with a 4px inset holds 8px rows. Every
  content card is 12, whatever page it is on. The old `--r-*` roles remain only in what
  `spacing-legacy.json` lists. Round shapes are only for
  avatars, dots, status chips and the picker and switch pills.
- **Type.** Page titles are 36/650 at -.04em, line-height 40px, in the display
  face (32/650 at 36px on phones), always through `PageHeader`. A heading above a card is
  20/650 and a title inside one 17/650. Labels are 12–13px `--muted` in sentence
  case. Hero figures use the display face with tabular numerals.

  | Job | Size (px) |
  | --- | --- |
  | Labels, captions, dense rows | 12, 13 |
  | Body and controls | 14, 15, 16 |
  | Section and card titles | 17, 18, 20 |
  | Figures | 22, 24, 28 |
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
    pink `#c11665` in Blast Original and
    blue `#0053db` in Sui Coins. "Pink" in these rules means that accent.
  - Every page root names its palette in `data-applied-palette`, from the
    server's first byte. A root without one shows colours no trader has:
    `theme-roots.test.ts` fails. `/dev/ui` draws Blast Original for dark and
    Sui Coins for light.
  - Selection is a neutral thumb or fill.
  - Never write a palette's accent as a number, see-through ones included: mix
    it from the token. On a coin's picture or dark glass use the `--on-art-*`
    colours, because a light theme's own are too deep there.
  - The desktop rail uses the accent for its active icon. The helmet, Launch plus
    and Home’s active tab underline carry the brand accent. Account verification
    uses the ink check. A verified coin has a pink check beside its name
    or ticker, with “Verified” on hover. Write "PnL".
  - Green and red (`--up`, `--down`) mark price moves, PnL, and labeled swap directions in Launch activity. A to-do
    or a missing value is the attention ink (`--warn`); a done message
    is neutral ink, with no glow. A button that says "Successful" keeps its
    own fill (#1347).
    Stage colours come from `.status` with `data-tone`.
  - Use ink and grey for neutral comparisons.
  - A split is one ring everywhere (`AllocationDonut`): a coin's page, a form as
    it is typed, its review and a presale's page. Whoever takes part, the pool and
    Blast keep one colour each; other wallets take the `--allocation-color-*` in order.
- **Motion.** Use `--t1` (120 ms), `--t2` (200 ms), `--t3` (280 ms), `--t4`
  (300 ms) and `--ease-std` (the strong ease-out; `--ease-io` for on-screen movement,
  `--ease-drawer` for sheets and sidebars; script reads the same values from
  `blast-ui/motion-tokens.ts`): roughly 120–180 ms for feedback and 180–240 ms for
  secondary disclosures, and 300 ms at most for UI motion. Keep
  frequent keyboard actions immediate, transitions interruptible and input usable;
  no decorative bounce/counting through financial values. 
### Surface, type and control roles

- Desktop text and spacing keep the board size while columns use extra viewport width. Phones scale a little, and browser text enlargement works everywhere.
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
- A page is one of two widths, and the shell sets them (`--page-max` in `blast-ui.css`).
  - Home, a coin's terminal and a presale use the whole workspace, up to 160rem. A presale's picture and name
    stand exactly where a coin's do, so going from one to the other moves nothing.
  - A page that is a list of records (`isListPage` in `nav.ts`: profiles, wallets, Signals, Claims, History, Invites,
    Vestings) uses the whole workspace too, so its edges are the header's and the dock's. The room goes to more records:
    `DataList` puts them in two columns from 72rem, and in three from 108rem when there are more than 18, read left to right; one record alone takes the whole line.
    A new day starts a new line. No part of a page leaves an empty column beside a list: a link or a short form stands on the
    title's line. A ranking stays one column, so the leaderboard is a reading page.
  - Every other page is a reading page: one column of at most 67.5rem, centred beside the rail. A form
    with a single column can be narrower. `lint:ui` refuses a page that sets its own cap.
  - The header and the dock keep the workspace's edges on every page.
- The shell draws the page's bottom edge: the page colour rises behind the dock or the tab bar, so no
  slice of a row shows around them. A page with a second bar above the tab bar marks it `data-second-bar`.
  No page draws its own fade.
- Use the existing shared spacing and radius roles. Align each composition's
  content edge and the title, facts and action edges inside a surface. Margins
  adapt to available space.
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
  rings. Use tonal fills for selection and neutral `--focus-color` for visible keyboard focus. Brand and status fills
  retain their semantic colors. Choose foreground/background pairs by measured contrast,
  including hover and focus: normal text at least 4.5:1, large text 3:1, and
  required control boundaries/focus indication 3:1 against adjacent colors.

### Floating surfaces and glass

Use [Home hierarchy](#home-hierarchy) for ordinary controls. Use the kit’s
raised variant only where an action needs emphasis. Keep one selected thumb
and distinct keyboard focus. Use shared radius tokens.

Every dialog and sheet has the same head, in the body UI family. On a desktop the title
is 21px at 600 (`k-title`) on the left and the close is on the right. On a phone the title
is 17px and centred, with a round close on the left; a step that has Back puts Back
there and the close on the right. Brand display type remains for identity and
prominent product figures. Use tonal
groups for quick-trade holdings and keep each holding’s amounts, PnL and actions
adjacent. Align PnL labels, amounts and percentages in consistent columns with
tabular numerals; use shared primary Buy and secondary Sell buttons. A field
in a form, a select and a picker that opens from a form (`DisclosureButton
variant="field"`) share one box: 40px tall, or 44 in a form, with a clear edge that
reaches 3:1 on the page, a card and the field itself in every theme. A search in a
toolbar keeps the toolbar's quiet edge. The box is drawn once, in the kit: a page sets a
field's width, never its fill, edge or ring, and `lint:ui` refuses one that does. An open
amount has none by design: its label and figure mark it, and its line draws at rest
under increased contrast.
Contrast, disabled/busy behavior, keyboard focus and
financial precision take precedence over surface effects. Increased contrast
strengthens control boundaries independently of reduced motion/transparency.

Opened surfaces use the kit's thick glass material. Menus, popovers (Quick buy and Sound
included) and dialogs (Swap included) share the same
neutral tint, lit edge and elevation. Keep the existing layout for each role.
The desktop rail is the exception: it is a flush strip on the page background
with a stable width on every page. The phone's tab bar and lane pill are solid,
on the fill its other controls share (see [What is settled](#what-is-settled)). The
material turns opaque, with no blur, under increased contrast or reduced
transparency.

Inside glass, a fill one step up from the surface (a highlighted or selected
row, a tile, a hairline) is a tint of ink, not a fixed grey, so it stays visible
on whatever shows through. A sticky footer or fade inside glass paints
`--glass-solid`, the opaque colour that matches the glass, never `--card` or `--bg`. A
selected row inside glass takes an ink tint (`--track`). Faint text on glass
reads `--glass-faint`. `Sheet` is the same
glass over the same dimmed page. Inside it `--card` is the glass's own ground, so what
sticks to an edge there covers the content without a seam. A sheet with a button bar on
its bottom edge (`SheetCta`, `SheetDock`) is that solid ground all over, and the bar draws
the sheet's edge on, so it reads as one surface. A sheet that holds its height puts its main
button on the bottom edge, with the free room above it.

## Shell and pages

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
  Give every phone page the same header: the logo (or the way back) and the
  portfolio value, nothing between them. Keep normal service status in Profile.
  Show active warnings beside the logo and keep their details open through recovery. Keep action
  blockers and retry controls where the user acts. The portfolio value and
  daily change open the wallet. Draw that button the same on every phone page,
  as bare figures with a chevron and no box. Give the 24h strip a full-width row of its
  own below the header on every phone page that has one. It scrolls away with the page.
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
- **Page structure** (2026-11-14, TS-5, KA-2):
  - A tab row offers at most three choices. Profile holds positions, trading history and account tools. Claims includes vesting unlocks, holder rewards, creator earnings and launches. The presale catalog is Live · Upcoming ·
    Ended. What you created lives on your profile, and an old `?view=mine`
    link opens it.
  - Your profile is Created · Backed · Activity; someone else's is Backed ·
    Activity. A backed row carries its thesis on one line.
  - A rail destination, your own profile included, has no back bar.
    Every other page under one draws `BackBar` over its title, at one distance on every page.
  - The way back is one part, `PageBack.tsx`: the arrow and the page it names, in plain words with no
    box (Jose, 2026-12-23). In a header the helmet stays, then a thin line, then the way back; a phone's
    header has the arrow only, and so has a desktop header with no room for a readable name. Drawers,
    dialogs, sheets and the wallet map use its `BackButton`, without the helmet.
  - A trader's PnL periods read 1W, 1M and All on a profile and on a wallet page (`PNL_PERIODS`).
  - A page says "nothing" once. On Claims the top line says it and each section shows a muted 0.
  - A popover has one leading action, and its Close is a ghost button
    (Service status: Refresh, then Close).
  - Search that finds people but no coin says "No coins match “term”." above
    the people.
  - A held coin with no coin page is a plain row, not a control that does
    nothing.
- **Profile** links to Invites.

- **Presales.**
  - Cards lead with the cover photo. Raise amounts show in the sale's raise
    coin (SUI or USDC), never `$` for a SUI raise.
  - Covers are stored at 3:1 (1536 × 512), so cards show 3:1 (2:1 on phones).
    A live sale's page opens with a band of the cover (5:1, 4:1 on phones), so
    the raise and Commit stay in the first view, and About shows it whole.
    Create recommends 3072 × 1024 px, at least 1536 × 512,
    with logos inside the centre safe area.

## Marks and charts

- **Venues.** A trading venue (Cetus, Bluefin, Aftermath) shows as its
  `DexIdentity` icon, with the name as accessible text, not as a word.
  Where the person picks a venue (a pool picker, a Raise-in choice), the
  name shows beside the icon (2026-11-14 design pass).
- **One picture per meaning, one file.** <a id="one-icon-set"></a>
  `blast-ui/Icons.tsx` draws every icon and every page imports it from there
  (Jose, 2026-12-24). A drawing sits in the middle of its own box, so no page
  nudges it. The bolt is Quick Buy and Blast mode, the coins what a quick buy
  spends (Quick Buy Settings), the helmet Blast, the check verified or done,
  the megaphone a boost, the flame HOT, the plus a launch, the sliders filters and
  settings, the tray something to claim, the arrow to a line a file saved, the gift rewards, the envelope invites
  and the rising line trending. A picture for a new meaning goes in that file;
  `Icons.test.tsx` checks that it is centred and new.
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
  rank, the pink check on a coin is "Verified", the dashed line is "Your entry".
  Blast's indexer defines each concept and the web follows its labels. A new
  concept starts as a text chip and gets a glyph here once it is live
  (2026-12-18, Jose).
- **Charts.** Use KLineCharts for the coin detail chart. Use the existing
  Lightweight Charts components elsewhere. Preserve chart-specific
  options: line coloured by the move, a soft area fill, faint grid, muted
  tabular axis text. Prices use subscript zeros from four leading zeros
  (`$0.0₄812`, `$0.0₈182`), never e-notation.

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

## Grouping and dividers

Start with alignment, type and white space. Keep related fields one component
step apart (`--blast-space-4`, 16px at default text size). Give a new group
24–32px (`--blast-space-6` or `--blast-space-8`). Reserve smaller steps for
details such as a label and its value. Let short screens scroll. Stack columns
when space runs out and keep the last action reachable above fixed navigation.

Keep a disclosure and its fields on the parent surface. Use indentation and
a larger trailing gap to show where it ends. Before adding a card, fill, rule,
inset shadow or pseudo-element, name the change in task it communicates.
Remove it if spacing alone communicates that change. Controls, selected states,
focus rings, validation and boundaries of floating surfaces keep their cues.

Launch uses one solid card, because it holds the Launch button; on a phone the form sits on the page. Identity leads into configuration with 32px of space.
One 1px theme hairline starts the financial review, with 24px before costs and
at least 16px before the action. The review owns the line in loading, collapsed
and expanded states. Increase its contrast when requested.

Review both themes at phone and short desktop sizes, with disclosures open and
closed. Check the actual gaps, control focus and scroll clearance. The web
`composition.test.ts` guard flags common structural CSS patterns. Record the
purpose and visual evidence for any new exception in the PR.

## Fade cards

Use [FadeCard.module.css](../../apps/web/src/components/blast-ui/FadeCard.module.css)
for page content cards, including lists. On a phone, a list that is the only
one on its screen takes no card: the rows sit on the page. Keep floating menus, sheets and
interactive controls on their own surfaces so they remain distinct from the page.

- Compose `surface` on the kit card. Start at `--card` and reach `--bg` at
  the bottom or 35rem, whichever comes first. The first 3rem hold the title
  colour.
  Draw no top rule, side outline, inset ring or divider between the heading
  and the first row.
- Add `solid` to a card that holds its main button: the trade ticket, Launch, the
  Airdrop summary, a presale's side box, creator fees and a vesting claim (Jose, 2026-12-23). It
  keeps `--card` to its bottom edge, so the button sits on the card. On a faded card
  it floats on the page. Lists and cards that only inform keep the fade.
- Compose `heading` on a positioned title. For sticky titles, set `--card-pin`
  to the sticky offset. A pinned
  title follows its own card's colour in both scroll directions. Keep a
  readable static surface when scroll timelines are unavailable.
- Fade only the background. Preserve text, icons, focus rings, live flashes
  and touch targets. Check short and long lists, both themes, and the top,
  middle and bottom on phone and desktop. The final row must be as legible
  as the first.

## Page parts

Every route composes these from `apps/web/src/components/blast-ui` and never
hand-rolls them.

- **Switches** come from `kit/Seg.tsx`, the only one: `Seg` for one choice, `SegTabs` for panels
  and `SegLinks` when each choice has its own address. A coin's own tabs are text (`UnderlineTabs`).
  - All share the opaque `--seg-track` surface, a single 1px `--seg-edge` and a solid `--thumb` selection. Keep a distinct keyboard focus ring.
  - A palette mixes `--thumb` from its own `--track`, and the two stay at least 1.2:1 apart. A count on the chosen option is `--ink-2`; `--muted` is too pale there.
  - A chosen toolbar button uses `--toolbar-selected`, mixed from the card. Gains and losses are written on it, and they stay at least 4.5:1.
  - Use visible labels for stages and periods. Home's List and Grid icons each need an accessible name and a tooltip.
  - Every segment is the same width, so the thumb never changes size. The row fills its container; `fit` makes it as wide as its longest label needs.
  - Segments are 32px high with 13/600 text (`sm` 28px, `lg` 40px); under a finger 40px (`sm` 32px), and each answers a press 44px high.
  - A label stays on one line. When it does not fit a 320px phone, write a shorter one.
  - Links carry `aria-current`, so the address stays the source of truth.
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
- **Chevron meaning.** Up/down opens or closes content, including menus
  and pickers. Left/right navigates to another destination or steps through
  items. A focus jump, scroll, retry or reset needs only its action label.
  For missing fields, lead with an amber `AlertCircleIcon` and name the fix
  (“Add logo”). Tapping it focuses the first problem. Keep read-only status
  free of chevrons and show price movement with signed values.
- **Dropdown triggers.** Menus, selects, coin pickers and disclosures use
  `DisclosureButton` or `SelectField`. The 16px chevron is built in and turns
  when open; features never draw their own arrow. A native `<details>` takes
  `DisclosureSummary`: a full row for a section, `inline` for a quiet line among text.
  The lint rejects a bare `<summary>`, which brings the browser's own triangle.
- **`kit/Checkbox.tsx` and `kit/Switch.tsx`.** Checked is pink with a white
  check or knob, from the 2026-12-02 boards. Features never restyle a native
  checkbox with `accent-color`. The whole label is the 44px target. `Switch`
  is 56 × 32 in sheets and popovers, 44 × 26 (`size="sm"`) in the bottom bar
  and 32 × 20 (`size="xs"`) in the chart's Overlays and Indicators menus.

ESLint `blast-ui/shared-patterns` enforces these for production TSX:
- no raw `.k-seg` or `.empty` markup, and no hand-built `role="tablist"`, outside the primitives;
- no hand-drawn chevron path inside a trigger;
- no 24-unit drawing outside [`Icons.tsx`](#one-icon-set).

`scripts/shared-patterns.test.mjs` enforces the CSS side:
- keep selection fills and focus neutral. Use the shared Home tab indicator for its pink underline.
- no corner radius outside the roles and the boards' radius scale.

Both use per-file ledgers that may only shrink.

## Home hierarchy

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

## Trading surfaces and live figures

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

### Trade ticket composition

What you pay and what you get have no box, fill or edge. Space and the flip arrow part
them, and a 1px line shows under the figure while it is typed. Quick amounts are words at
the end of the dollar line, with a fill on the picked one only. Each setting is one line:
its name, then its choices. Use `AmountField`, `AmountOutput`, `FlipButton` and
`<Presets surface="toolbar">`, or `TradePanel` on the coin page. An address stays in a
`FieldBox`. The sides read "You pay" (or "You sell") and "You get", the last quick amount
is "Max", and every form ends in the kit's 48px button with `--rd-m` corners.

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
reserve a footer gap; an error opens its own space in one smooth move
([rule 30](#transaction-form)).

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

## Product hierarchy

Coin summaries present identity, economics, state, then action. Transaction
surfaces expose amount, asset, balance, estimated result, price impact, fees,
slippage, and network before signature. Previews are explanatory.

Loading states name the operation. Empty states offer the next useful action.
Errors explain what happened in one sentence, and offer a retry only when a retry
can help. A row that opens nothing is plain text, not a dead button or link.
Prices read in dollars with subscript zeros (`$0.0₈182`).

A failed read is never an empty list. When service health says the market
source is late, Home and Bonding show one page-level line (`ListsLate`, with Try
again) instead of their empty or
still-loading sections; a section with rows stays, and an empty the person
caused (a search, a filter, their own launches) keeps its own words. One failed
health check after a fresh healthy one is not late. A list with no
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

## Modal focus

A drawer, dialog or docked sheet owns attention from mount through exit.
Use the kit's modal primitives. They attach `focusModal` to the portal and
desaturate the backdrop. A native modal holds the same focus while shown.
Keep financial updates and expiry times live. Skip background feedback with
`behindModal(element)` after recording the latest value so a missed trade
cannot flash on dismissal. CSS loops resume in place. Mark finite playback
clocks with `data-playback-clock` to pause them too. Apply this rule to menus that dim the page,
including the phone Profile menu. Leave popovers without a scrim active.

On a phone, a menu longer than a few rows is a bottom sheet (`KitMenuSheet`),
never a box in a corner: full width, in thumb reach, pulled down to close. It
fits without scrolling: full rows for the account, then places as tiles three
across, then settings as one strip of icons over words (Jose, 2026-12-24). A row
that unfolds stays where it was tapped.

## Mandatory interface acceptance rules

Inspect the current Home and the affected components. Preserve the matte lanes,
pink active tab underline, neutral focus and meaningful live feedback.

1. Never use inline expansion to reveal a full address, identifier, exact
   amount, or alternate timestamp. Use a shared inspection overlay.
2. Keep essential information and the primary action visible without disclosure.
   A main button that is off says why on the button itself (rule 18).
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
    sheet button area's fade (1.5rem, clear to `--bg`), so what scrolls
    under it softens instead of being sliced. At 390 × 844 the last field
    above the bar ends at least 8px above the fade: the folded column's card
    drops its chrome on phones and renders nothing when it would be empty.
18. <a id="main-button"></a>A main button that is off says why on the button
    itself, where the trader already looks, never in small print beside it
    (Jose, 2026-12-23). `MainAction` replaces the verb with the first thing
    in the way, as an instruction with no full stop: "Enter an amount",
    "Add a picture", "Not enough SUI". The words are full ink on a quiet
    fill with a field's edge, and a screen reader hears each new reason.
    `tone="wrong"` adds a warning mark for a value that cannot go through;
    the default is for a form that is not filled in yet. A press always
    leads somewhere if it can: `fix` solves it ("Use $5 minimum") and is
    drawn in ink, never in the trade's pink; `goTo` moves to the missing
    field. A press does only what the button said when it began, so one that
    starts on a reason or on "Sign in" never trades, and the second tap of a
    double tap does nothing. A button that sends money to an address passes
    `terms` (coin, amount, address), so a press does nothing when one of them
    changed before it lifted. It is never a submit
    button: Enter in a field does not trade. Nothing beside the button
    repeats the reason. A failure with a code keeps its sentence and code on
    the line above. While a balance or quote is read the verb stays and no
    reason shows (`waiting`); a sent trade shows its running verb
    (`working`, "Swapping…") with no ring. Keep a reason under 34 characters
    so it fits one line at 390px; a longer one takes a second line and is
    never cut. Empty optional review rows stay blank. Signed out, the button
    reads "Sign in". A fee the wallet pays is a fact row
    ("Network fee", "≈ 0.002 SUI"), never in the button label. Labels carry no
    "+" or "↑" glyphs ("Add recipient", "Upload").
19. An error is a plain sentence and its retry, never a code or a reference
    on screen (Jose, 2026-12-25: errors were "too technical"). Build it with
    `diagnosticMessage`/`publicErrorMessage` and render it with
    `DiagnosticText`, which keeps the code on the element as
    `data-diagnostic` for support (`docs/errors.md`). A load error is its
    title and "Try again" (`DiagnosticCode`), never a body that repeats the
    title; a sentence that says more than the title (“Your account could not
    load.”) stays. A failure toast passes `tone: "error"`, so it stays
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
    There is one toast, `blast-ui/Toasts.tsx`. The viewer's own transaction
    passes `transaction: { digest, status }`: a green check, what happened and
    "View transaction" for ten seconds; `pending` until Sui shows it. Later
    news of the same transaction reuses its id. Everybody's trades belong to
    the header's live tape, never to a toast.
    A clear control or title has no line under it (Jose, 2026-12-25): first
    find a better name. A line stays when someone could lose money, can't undo
    it, or gets stuck without it; then it is one short sentence beside the
    thing, shown at that moment. A warning has its icon as well as its colour.
    Other detail goes behind an info popover or a disclosure.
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
    Review is one form (Jose, 2026-12-23), drawn by `ReviewHead`,
    `ReviewGroups` and `TransactionForm` on Launch and on Create presale: the
    banner, logo and name; what the coin is worth at each step
    (`MarketCapPath`); one closed row a group with a short value ("Token
    split · Buyers 45% · pool 30%"), the wallet's signatures last
    ("Signatures · 3 in your wallet"); what it costs; and the button. Every
    row is one line: a short name and one figure. Only a wallet's address
    takes its own line, in full. Review never opens a group by itself: a
    group with a missing or wrong value says so on its row in the attention
    ink (`--warn`, 6.11:1 light, 11.17:1 dark; "Check token split"), and the
    button names the first thing to fix. A cost or a limit is a row ("Fee
    refund · None", "After publishing · You can’t edit it"), never a sentence.
    The name and ticker stand at the top, not in a row as well.
25. A ticker is one shared class (`.ticker` in `blast-ui.css`): it stays whole when it fits
    its line and breaks anywhere only when it cannot. It is never clipped, cut
    to an ellipsis or pushed past its card. `Ticker` renders one; `TickerText`
    sets each ticker inside a sentence (the money sentences), whose box takes
    `min-width: 0`. Home list rows are the exception. On desktop keep every row at 4.5rem with
    one line for ticker and controls and one for figures. Shrink the chart first,
    fold grouped links into More, then ellipsize an oversized ticker. Keep its
    full text on hover and in the row link’s accessible name. On phones (Jose, 2026-12-10: a coin
    carrying a lot of data must not break the row): a row is two lines, 4rem (3.5rem in Focus), and the
    price line has its own column beside the market cap. Its name line is held to two
    lines and a long ticker clamps with an ellipsis there, because the only other
    way to fit it is to grow that one row past its neighbours. The whole ticker
    stays in the accessible name and on the coin page. Write it as `$PIP` in every flow
    ("Create $PIP", "Publish $MRDN"), and a signing step reads the same in the review list and the signing sheet (one label source per flow). A money amount is never cut either: its
    type scales to the width available in the swap field (`AmountFit`). An amount and its unit
    or ticker never wrap apart: a no-break space joins them ("9.5M PIP",
    "100 SUI"); a long ticker still breaks inside itself. A coin chip is as
    wide as its ticker, up to about eight characters in full.
26. The presale publish 3D scene (`CreateLaunchScene`), its rocket celebration at
    its current length and the Back buttons in the step flows are exceptions Jose
    made (see [What is settled](#what-is-settled)). Do not judge them against the
    restraint rules above.
27. A fee or token share reads as set, never rounded to a different number:
    Blast's 2.5% shows 2.5%, not 3% (`pct`, `pctText`). Whole-percent
    rounding (`share`) is only for figures the curve projects.
28. The words of any other disabled button still meet 4.5:1: `--muted` on
    `--track` (4.77:1 light, 5.85:1 dark), never `--faint` (2.18:1, 2.81:1).
    A main button's reason takes `--ink` (rule 18). Text that refreshes in place (a rate
    being asked again) stays `--muted` too. A switch's off track carries a
    `--muted` edge so it reaches 3:1 against the card.
29. In a step list (signing and publishing sheets) the current step's icon
    is ink with the page colour inside and no edge, never pink; done steps
    are the chip fill with a check. An open sheet is never idle: before the
    first step reports, it says "Opening your wallet…" and marks step 1 in
    progress. Copy uses full stops, never exclamation marks, and curly
    apostrophes (’) in every user-facing string.
30. <a id="transaction-form"></a>Every form that builds a transaction is one
    layout, `TransactionForm` (Jose, 2026-12-23): what you set (one amount or
    two), its settings, the facts, what went wrong, the button. The places
    never change order, so a trader who knows one form knows them all.
    - Facts are rows, the name left and the value right. A form has no
      sentence and no paragraph. A risk or a cost is a row too: "Once
      sent", "Cannot be reversed". What can cost the trader money is never
      behind Details. `lint` refuses a `<p>` beside a `TransactionForm`.
    - A row is one line at every width, 264px the narrowest (Jose,
      2026-12-23): a name of one to three words and one figure, about 34
      letters together. What does not fit is worded shorter, or is two rows.
      "Sell at ≈ $27.4K", "≈ 19.8 SUI", never "If market cap rises to about
      $27.4K", "Tries to sell for about 19.8 SUI". An estimate wears "≈". The
      one exception is a wallet address, shown in full under its name
      (`wide`). A figure is never cut, only a coin's very long name.
    - Why it cannot be sent is on the button (rule 18). Why the last press
      failed is the `error`: red, centered, right above the button, with its
      code (rule 19). A trader who said no in the wallet reads the same place
      in muted ink (`notice`), because nothing failed.
    - A failure before sending stays in the form, never in a toast. Once
      sent, the toast speaks.
    - Nothing jumps. A place that changes height moves there in 280 ms
      (`SmoothHeight`), and the button's words, a value that replaces its
      placeholder and an error fade in over 200 ms (`useStateReveal`). A live
      figure that only changes does not fade. Reduced motion keeps the fades.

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

### Apple guidance and BLAST decisions

Apple's [layout](https://developer.apple.com/design/human-interface-guidelines/layout),
[motion](https://developer.apple.com/design/human-interface-guidelines/motion),
[disclosure controls](https://developer.apple.com/design/human-interface-guidelines/disclosure-controls),
and [accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility)
guidance informs hierarchy, consistency, purposeful feedback, adaptable layouts,
and accessible interaction. Apple supports progressive disclosure for relevant
secondary content. The rulings and acceptance rules above are ours and win where
they are stricter. No outside guidance overrides financial truth, accessibility or
the lifecycle rules.

## Workflow

1. Name the decision and the three most important facts. Capture the existing state.
2. Find the shared implementation and check all affected callers. Add any
   new variant and examples there. Keep product data and permissions in the feature.
3. Compare the same task at the same size in both themes and verify the
   affected interactions. Report any coverage gaps.

## Verification

Follow the [repository review policy](../../AGENTS.md#pr-reviews).
Give the independent reviewer the same data, viewport, state and theme before
and after. Include interaction evidence. Compare rows with and without optional
data and badges side by side. Report remaining gaps.

Verify at the widths people hold. Phones: 320, 393, 402, 440, and a folding phone at 466 and 626. Tablets:
744, 834, 1024 and 1194. Laptops: 1280, 1440 and 1728. Wide: 1920, 2560 and 3440.
`apps/web/e2e/home/widths.spec.ts` opens 12 pages at each of them. It fails on sideways scroll, a button, tab or
title on two lines, a page wider than its measure, and a last control left under the bottom bars. At every width:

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
