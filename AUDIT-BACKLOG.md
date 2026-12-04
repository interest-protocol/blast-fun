# Home V2 audit backlog (2026-12-04)

Source: Jose's audit prompt against live `dev.blast.fun` (branch `dev`, tip `5eb35190`),
plus items he added in conversation. Branch: `fix/v2-home-audit` off `origin/dev`.

Status: `todo`, `doing`, `done`, `skipped (reason)`, `decision needed`.

## Ground rules
- Fix the cause, not the symptom. If an item is intended, say so and skip it.
- Never leave a data cell blank: `-` with a tooltip saying why; `New` / "since first trade"
  when a coin is too young for a 24h window.
- Check each section at 1470, 1440, 1280, 1220, 1219, 1100, 1024, 900, 761, 760, 600, 430,
  390, 375, 320 px, dark + light, with reduced motion and reduced transparency on.
- Apple fluid-interface + Emil Kowalski motion rules.
- We MAY go beyond the design artifact where it is an improvement (Jose, 2026-12-04).

## P0 bugs
- P0.1 DONE - Popovers hidden behind the dock. The hiding half was already fixed earlier on this branch: the popover layer is z-index 40 inside a z-index 48 positioner, the dock gutter is 25, and on both the block frames and the real /feed page every point down a popup paints the popup, Sound and the quick-buy Done button included. What was left was the gap. A popover that rises keeps 8px below itself, but it measures that from its button, and all four dock buttons sit 8px inside the dock's top edge, so the 8px was spent on the dock's padding and the two glass edges met with no seam. The offset is 16px from the button now, which is 8px of air above the dock. Only Quick buy, Sound and Hotkeys rise, so the base rule carries it. Measured at 1440x900 and 1440x700: all three clear the dock by 8px, none runs off the top, and the tall hotkeys panel still scrolls inside itself rather than being cut.
- P0.2 DONE (in 2edf050a) - Header not sticky as a whole. Already fixed earlier on this branch and verified again here with forty rows scrolled under it at 1440x900: the logo bar sticks at the top (64px) and the lists row sticks right under it (64px, 40px tall), so the two read as one band. Neither is transparent; the board puts the glass on a ::before, which is why a first reading of the elements themselves said "no blur" - both carry a 78% background behind blur(20px) saturate(160%), and the lists row carries the soft bottom fade as a mask, which is visibly eating the first row as it passes under. The rail is glass at all times rather than on scroll, which is the same promise kept more simply.
- P0.3 todo - Quick buy ignores chosen currency; dock 5 USDC but rows still "1 SUI". Rows follow the dock; pool-currency-only coins show that currency + tooltip or auto-swap.
- P0.4 todo - No balance check on quick buy. Disable below amount + gas reserve via aria-disabled, tooltip "Need 5 USDC - you have 0.09", tap opens wallet sheet on Deposit, grey out presets above balance.
- P0.5 DONE - Profile picture not shown on visible avatars, Account button, rail "Your profile"; icon stays as fallback only. None of the three took a picture at all, so the glyph was the only thing they could draw, and the viewer context carried no picture either. `AccountFace` draws the reader's own picture from the shared `me` read, with the glyph for a reader who has none and when a picture will not load. Fixture frame `desktop-rail-picture` shows both cases.
- P0.6 DONE - Dock overlap ~761px: balance pill "$225" with the lightning icon over it. Fixed hide order. Reproduced, but it is not a 761px bug: the dock hid controls at fixed window widths (.pf-io and today's change at 900px, the X and Telegram links at 880px, the hotkeys button at 840px) while the width the row needs comes from the data. A $14,251.95 balance needs 873px of row, $1,284,000,000 needs 989px, so every balance had a band just above 900px where the row had already outgrown the dock and nothing had been hidden yet: the links hung 45px outside the glass edge at a 1024px window and 129px at 940px. No window width can be right, because the window never knows the balance. The dock now measures itself (dock-fit.ts, and dockFit in the board's script) and drops its cheapest control until the row fits: links, then the hotkeys button, then sound, then Deposit/Withdraw/Bridge, then today's change last, because it is the only figure there. Taking one back needs 12px to spare, or a live figure a pixel wider made the links blink once a second. Measured on every dock example at 1470-761px in both themes: nothing spills, and an ordinary balance now keeps today's change and the wallet buttons down to 761px, where the old board hid them at 900px.
- P0.7 DONE (in 9fbf9240) - Empty ~70px gap on mobile <=760px between header and tabs (empty ticker slot). Filled, not collapsed: the slot is the live buy pill's, held at 44px so the first buy lands in place instead of pushing the tabs and the whole list down, which is the no-layout-shift ruling. It was sitting blank because no buy had arrived yet, and a blank band under the header reads as a broken page, so it now says what it is for: a bolt and "Live buys land here".
- P0.8 DONE - Names cut off in Graduated even at 1470px (64px fixed sparkline). The lane is 356px at every page width, so this was the row's own budget, not a responsive one: the name column took what was left after a rigid 64px chart and got 102px, less than 11 characters. The name column's basis is now its content and the chart's shrink is weighted far above it, so the chart gives way first, down to a 40px floor; the name's own floor is eight capitals (76.8px). Flex shrinking is proportional and the line always lost a fraction of a pixel to it, which is enough for an ellipsis, so the chart is drawn only where an ordinary row never has to shrink it: under a 366px lane it goes. On today's 356px lanes the name has 178px instead of 102px and no chart; the wider Trending and Following lists, inside no lane, keep the chart in full.
- P0.9 DONE (ring geometry + graduated ring removed + 0% dot) - Logo does not fill its bonding ring. New: 40px/8px tile vs 48px ring offset -4px, 15px path radius. Graduated: 32px/6px tile in a 13px ring. One size+radius value drives ring path and image clip everywhere (row 40/32, grid card, mobile, portfolio, search). Remove tile background/padding. 0% must draw a faint full track, not a dot at 12 o'clock; colour by stage, gold near graduation. Transparent/white logos (SUISHI, LIQ) must still fill the shape.
- P0.10 todo - Search results mis-sized and under the dock; replaced by the centred modal (P3.2).
- P0.11 todo - Shortcuts out of order after reordering. Tie to position, Q W E R left to right, live in the reorder menu. Jose: shortcut keys may only show on hover.
- P0.12 todo - Deposit window jumps in size from its centre. Reserve height with a skeleton or animate with a spring.

## P1 missing data
- P1.1 todo - Launches New: 8 of 20 rows (PRUNE, SUISHI, LIQ, ZX, SCB, FUD, TINDER, RBF) have no price/mcap/24h%. Curve gives starting price + mcap; show "New" until a 24h window exists.
- P1.2 todo - 24h % tracks SUI/USD drift (8+ coins at exactly -3.2%, same price, no trading). Compute in quote currency or label "USD change".
- P1.3 PART DONE (filter + presales flag + real volume; columns/infinite scroll to come) - Trending almost empty: 3 coins at 24h, 1 at 1h, all "Volume $0"; production lists 20 with real volume. Restore production columns (rank, Coin + age + venue badge, Price, 1h/24h %, sparkline, Vol for the window, MCap, Holders + "top 10 - X%", Status, Buy). Two columns headed "24h" need distinct labels. Hide "Show more" at the end of the list.
- P1.4 DONE - Graduated rows have mcap and % but no price. Both rows now write the ticker, a separator and the price. The board drew a 44px sparkline on that line instead; measured, a phone line holds one or the other at every width (158px at 430, of which ticker, separator and a price take 120), so on the phone the price has it and the day's shape stays the % change beside it. Desktop keeps its own chart, which sits in its own column. Under 361px the ticker gives way rather than the price, and the price itself ellipsises last of all. The fixtures priced every graduated coin: a cap is read from a price (`marketCapOf`), so a graduated row with a cap and no price was a state the model cannot produce.
- P1.5 todo - Portfolio Gain always blank; "In $X" cost on Nogas only; add total and today's gain at the top.
- P1.6 todo - "Partial" hidden (only in an aria-label). Production shows "$226.77 - Partial".
- P1.7 todo - Mobile wallet sheet does not add up: $225.84 total, only SUI ($2.70) and USDC ($0.09) listed. List coin holdings or a "Coins - $222" row linking to Portfolio.

## P2 match the design
- P2.1 todo - Activity ticker in the header, desktop and mobile (mobile: the row under the header).
- P2.2 todo - Tab order Launches, Trending, Following, Posts (Q W E R) with an unread dot on Posts.
- P2.3 todo - Timeframe label ("24h") in each column header beside the filter icon.
- P2.4 todo - Daily gain in the dock and mobile header, same decimals in both.
- P2.5 decision needed - Default quick-buy amount 2 SUI (design) vs 1 SUI today.
- P2.6 SKIP (design caps content at 1100px and centres it; live matches. Reopen only as a deliberate improvement) - Desktop width: content stops ~1100px and is centred, ~150px dead space at 1470px.
- P2.7 todo - Graduating column empty. Show the closest coins by bonding % when none is past 40%, message as a caption.
- P2.8 todo - Columns by width: 3 at >=1220, 2 at 900-1219 (Graduated as a tab or stacked), 1 with a stage switcher at <=899.

## P3 UX
- P3.1 todo - Merge Deposit/Withdraw/Bridge into one "Deposit" button with tabs inside. Mirror in the design file.
- P3.2 todo - Every panel a centred modal (approved product decision). Shared modal for Search, Portfolio, Wallet, Quick-buy settings, Tabs reorder, column filters, Account menu, Notifications. Centred, dimmed blurred backdrop, fade + scale 0.96->1 ~200ms ease-out, reverse on close, Esc/backdrop close, focus trapped and returned, one at a time, per-panel width (search ~560, portfolio ~720, settings ~400), height never jumps. Mobile: bottom sheet with drag handle and swipe to dismiss. Search copies production exactly. Portfolio: total + today's gain + Profile link; columns Coin, Value, Gain, Cost, Actions; drop the "$" before tickers; amount on the Buy button. Sound: drop the panel, toggle from the dock with a toast.
- P3.3 todo - Make the glass show: remove the opaque strip, let lists scroll under the dock, bottom padding = dock height + safe area, soft fade at the bars, keep reduced-transparency and contrast fallbacks.
- P3.4 todo - Reorder drag: lift on press (scale 1.02, shadow, raised), pointer capture, neighbours slide with a no-bounce spring ~0.25s, settle on drop, grab cursors, full keyboard support with announcements.
- P3.5 todo - Grid cards: responsive 2-5 columns; square rounded image full width with only a small venue/stage badge over it; below it name + copy button, ticker - creator avatar + short address, "$MC" coloured by direction, % change, age; thin bonding bar or status once graduated; quick buy on hover (desktop) or always visible (touch). Sparkline below the image or dropped.
- P3.6 todo - Tap targets >=44x44 (quick-buy 60x32, notifications/grid/filter 36x36 today).
- P3.7 DONE - Mobile tabs overflow below ~406px. Lane tabs keep their words and scroll sideways; the chosen tab is scrolled into view.
- P3.8 todo - Breakpoints: settle on ~4 tokens (760, 1024, 1220, 1440), remove off-by-one duplicates.
- P3.9 PART DONE (stops land; off-screen pause to come) - Motion: stop lr-shine and hf-* loops under prefers-reduced-motion and pause them off-screen. Both stops existed and neither reached its target: the ring flame is coloured per tier so `[data-t]` outweighed `.lr-rsvg .fl`, and `.hf .hf-m`/`.hf .hf-c` outweighed `.hf path`. Fixed at matching specificity; spinners keep turning at 2.4s on purpose. Guarded by `reduced-motion-loops.test.ts`, with a ledger of 12 loops on Create, Onboarding and Profile that this branch does not touch.

## Found while auditing (2026-12-04)
- BU.1 DONE - A nine-figure balance pushed the notifications bell off a 320px screen and made the page scroll sideways. The money pill could never yield (`flex:0 0 auto` + `nowrap`). It now yields, day's move first, total last behind a 2.75rem floor, and a total of a million or more is written compactly through `short`.
- BU.2 DONE - A 404 coin logo left the browser's broken-image icon at the picture's full size. `onError` never fires for an image that finished before React arrived (HTTP cache, or server-rendered markup). `Tile`'s `ref` guard now lives in `coin-images.ts` and every remote picture uses it. Swap's balance mark was drawn raw and now goes through the same policy.
- BU.3 DONE - The press guard skipped `kit/`, so it covered none of Home's controls, and all 56 of their scaled presses cancelled the scale under reduced motion without dipping: a reader who asked for less motion got no answer at all. 28 board rules now dip to .7, the copy button gained the fallback it never had, and the guard reads `kit.css`.
- BU.4 todo - 12 looping animations still run under reduced motion on Create, Onboarding and Profile. Ledgered in `reduced-motion-loops.test.ts`. Onboarding's spinner and Profile's skeleton are one line each; Create's launch sequence is a design question (what a celebration looks like for a reader who asked for stillness). Own PR, not this one.
- BU.5 DONE - `HotTag form="phone"` was read twice: the pill and `RichLabel` both sit in the row's link, so a screen reader said "HOT, hot". Every form is now aria-hidden, guarded by `Tag.test.tsx`.
- BU.6 todo - At 320px the Launches tab strip runs together ("LaunchesTrendingFollowing", Posts off screen). Seen while checking P1.4; the tabs are P0.11 and P2.2's subject, so it goes with whichever is done first.
- BU.8 DONE - A rule that loses the cascade reads exactly like one that works. Five did in this audit, the last being the chart's shrink on `.lr-spark`, beaten by `.k-spark` lower down the sheet at equal weight. `load-bearing-rules.test.ts` now names each floor and stop this row depends on, with the value it has to win with, and weighs the sheet the way a browser does.
- BU.7 todo - `Sparkline form="sub"` now has no production caller; it stays in the kit because the board's own row markup still carries `.lr-sp` and its rules. Retire both together or not at all.

## P4 added by Jose in conversation (2026-12-04)
- P4.1 todo - Swap and Portfolio amount button looks weird; needs a look and a redesign.
- P4.2 todo - SUI does not appear in Portfolio, though the wallet sheet lists it. Relates to P1.7.
- P4.3 todo - Ecosystem coins should sort first in Portfolio.
- P4.4 todo - Portfolio category tabs: All | Ecosystem | Memes | Stables.

## P4 continued
- P4.5 todo - Infinite scrolling instead of "Show more", mobile first (Jose, 2026-12-04). Supersedes P1.3's "hide Show more at the end".

## Decisions taken
- P2.6 desktop width: the design itself caps content at 1180px (1100px inner) and centres it, leaving ~147px each side at 1470. The live build matches the design, so this is not a bug. Skipped unless Jose wants to widen deliberately.
- P2.4 decimals: the design deliberately differs - the phone shows `$14,251` with no cents, the dock shows `$14,234.13`. The real gap is the missing daily gain, not the decimals.
- P0.9 graduated ring: removed everywhere per Jose 2026-12-04, which also frees room for the cut-off names in P0.8.
- P1.3 volume: `volume_usd` is non-nullable in the contract, so unknown still renders as `$0` rather than `-`. Making it nullable is a separate, wider change (about 8 call sites).
