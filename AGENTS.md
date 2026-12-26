# Working in Blast

## Frontend design

**Design for a one-second read.** Before coding, name the one thing the
trader came to see or do. Give it the most space and visual priority.
Decide what they should see second and third.

**Every UI component follows the same rule**, including components used on
one screen. Before editing, identify affected callers, variants and data
states across routes and product versions. Fix equivalent presentations
together. Follow the [component checks](apps/web/AGENTS.md#component-consistency)
for implementation and review. Withhold approval if the PR lacks evidence
for any affected presentation or a regression test for an inconsistency fix.

- Keep frequent actions one tap away. Keep costs, risks, blockers and the
  next action visible. Put secondary facts a short scroll away or behind
  a clearly labeled control.
- Use available width before adding a row. Keep comparable figures aligned
  and leave enough room to scan and tap.
- Design the phone layout independently. Keep frequent controls within
  thumb reach. On a coin page, let the chart fill the space between the
  compact header and trade bar. Put ranges and tools below it and make
  optional overlays opt-in.
- Show trades, changes of ownership and milestones as they happen. Keep
  motion subtle and smooth. Loading, updates and opening or closing controls
  must preserve the user's place and keep tap targets still.

After implementation, make a **subtraction pass**. Challenge every default
element and remove redundant containers, borders, labels, gaps and overlays.
Verify the actual page in Chrome with live data on phone and desktop. Check
the first screen, scroll and try the controls. Compare states with and
without data and badges. Use [the web design direction](docs/design-system/BLAST-DESIGN-SYSTEM.md#direction)
for details and [web checks](apps/web/AGENTS.md) for verification.

## Boundaries

- Use the Blast SDK for reads, transactions and deterministic projections.
  Contract state and completed events are authoritative.
- Keep credentials server-side and scope private records to authorized users.
  Project browser props, API responses and log fields explicitly.
  Use `NEXT_PUBLIC_*` for public configuration. Place browser assets in
  `apps/web/public/`, server-rendered assets in
  `packages/server/assets/` and generated evidence outside the source tree.
- Define backend routes with Effect HttpApi and run workers in the shared
  Effect process scope. Keep signed admission and native request bounds in
  transport. Read `node_modules/effect/AGENTS.md` before changing Effect code.
  Follow the [backend layout](apps/backend-api/README.md#source-organization)
  for contracts, handlers and Layer wiring. Import Effect modules directly.
  Give runtime errors a stable name, tag or code ([errors](docs/errors.md#backend-convention)).

## Frontend design

**Design for a one-second read.** This is the first rule for every Blast
frontend change and review.

- Decide what the user should understand first, second, and third. Use size,
  weight, spacing, and contrast to guide the eye in that order.
- Match the homepage’s matte surfaces. Give each color a consistent meaning
  across screens.
- Keep comparable values in the same columns. Reserve space so missing data
  or an optional badge never shifts neighboring values or actions.
- Put secondary facts behind a tap. Use a tappable badge with a tooltip for
  a short detail or a separate tab for more information. Keep the primary
  action, costs, and blockers visible.

Check the result at a glance on mobile and desktop. Compare rows with and
without data and badges side by side.

## Customer-facing interaction quality

Every change a customer sees represents Blast. Design the moments between states alongside the screens themselves. Use the shared typography, spacing and motion tokens so the next action feels like part of the same product. Give immediate feedback, keep a stable point of reference, and use brief movement to explain what changed. A retry or dismissal must respond even midway through an animation. Follow [Apple’s motion guidance](https://developer.apple.com/design/human-interface-guidelines/motion).

Before shipping a changed interaction, try it at normal speed on desktop and a phone-sized viewport. Watch loading, success and recovery with real components. Check for jumps, clipped content and moving tap targets. Repeat with a keyboard and Reduce Motion, and verify that focus, meaning and the next action are preserved. Record what you actually exercised.

## Before changing behavior

- **Simplicity.** Start with the framework, an existing project helper, or an
  installed library. Before adding a custom hook or wrapper, name the concrete
  behavior those options miss. For a framework workaround, record what would
  let us delete it and how to check that behavior. Reuse the established
  implementation for the same behavior across routes and product versions.
  Treat deviations as bugs unless an explicit product decision calls for them.
- **One functionality, one component, one way of doing it.** A hard rule with no
  exceptions (Jose, 2026-12-23). When something new replaces an old version, move
  every place to it and delete the old one, its server path included, in the same work.
- **Scale.** For endpoints and calls between browsers, servers, Sui nodes and
  third parties, follow [latency and capacity](docs/architecture/latency-and-capacity.md)
  for 10,000 visible tabs. Compute display estimates in the browser and perform
  authoritative work once per committed action. Debounce input, honor freshness
  limits, and cache and coalesce shared reads. Configure concurrency limits
  through the environment. In the PR, report added browser and origin requests
  per second and state how each limit was measured or mark it as unmeasured.
- **Product.** Trending's paid spots follow their own rules: read
  [promoted coins](docs/social/promoted-coins.md) before changing them.
- **UI.** For user-facing UI or CSS changes and reviews, follow the
  [web guidance](apps/web/AGENTS.md#interface-quality).
  New and substantially changed screens must pass the Blast UI skill's
  [competitive benchmark and readability gate](.claude/skills/blast-ui/SKILL.md#competitive-benchmark-gate)
  using real app components and data before release.
- **UI copy.** Apply copy changes to every direction, variant, and state of the
  component in the same change. Share the rendering for equivalent content.
  Use amounts, familiar icons with text labels, and short rows for facts people
  scan. Use brief sentences for actions or consequences that need explanation.
  Check each affected variant before marking the change done.
- **Database.** Before opening a code PR, run the
  [local migration rehearsal](README.md#rehearse-database-migrations) and record
  the local target and result in the PR. The `public` schema has no replay path:
  accounts, follows, notifications, presale allowlists and the Season Zero cards
  live only there and in the nightly backup. Read [the backup guide](apps/db-backup/README.md)
  before a restore or a change to what that schema holds.
- **Docs.** The code is the docs. Write a page only for what code cannot say: an
  owner's ruling and its reason, a recovery step, a danger to money or data. Put
  a reason that belongs to one place in a comment there. When a change makes a
  page wrong, fix or delete the page in the same PR.

Target `dev` for anything a trader can see, and `main` only for work that cannot
change the UI: backend API routes that add rather than alter, blast-infra, and docs.
Jose, 2026-12-11: "Anything that impacts UI goes into dev", and `dev` reaches `main`
through the release PR, not through a feature branch. Dev web reads main's backend, so
an additive route on `main` already serves dev. Use the
[contributor checks](README.md#check-a-change) to verify the affected workspace.

## PR reviews

1. Run the affected tests and check visible changes on desktop and a phone-sized screen.
2. Get one independent review of the finished diff from the other company's strongest
   model: Astra through Codex when you work in Claude Code, the latest Opus through
   Claude when you work in Codex. Give it the diff, not your conclusions, and confirm
   which model answered. If it cannot run, report the review as pending and ask Jose.
   Use Fable only with Jose's approval for the task. If you are the reviewer, answer
   directly and start no other review.
3. Fix findings, rerun the affected checks, and merge the tested head once it is
   authorized and green. Respect holds and resolve open threads. After the merge, verify
   the merged tree.

CodeRabbit reviews only when asked. It is required for large releases (label
`deep-review`) and major infrastructure (`major-infra`). Ask once for complex code, such
as trading, wallets, signing, contracts, concurrency, migrations and significant backend
or database behavior. Skip it for everything simple. Before asking, read the full
policy, `documents/workspace/pr-reviews.md` in the private blast-home workspace. If you
cannot open it, do not ask: report that review as pending. Only the chat that owns the
PR asks, never twice for the same work, and nobody accepts paid overages.
