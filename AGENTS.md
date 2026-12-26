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
- **Product.** For launch creation, discovery, ranking, creator identity or
  post-graduation UX, read the [product decisions](docs/product/grill-me-and-explainable-discovery.md).
  Trending's paid spots are their own rules: [promoted coins](docs/social/promoted-coins.md).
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
  the local target and result in the PR. The `public` schema -- accounts,
  follows, notifications, presale allowlists and the Season Zero cards -- has no
  replay path and is backed up nightly to R2 by
  [the db-backup job](apps/db-backup/README.md). Read it before a restore, and
  before changing what that schema holds: the job's size floor and its three
  named tables are tied to the current shape.

Target `dev` for anything a trader can see, and `main` only for work that cannot
change the UI: backend API routes that add rather than alter, blast-infra, and docs.
Jose, 2026-12-11: "Anything that impacts UI goes into dev", and `dev` reaches `main`
through the release PR, not through a feature branch. Dev web reads main's backend, so
an additive route on `main` already serves dev. Use the
[contributor checks](README.md#check-a-change) to verify the affected workspace.

## PR reviews

Run affected tests and verify user-facing changes visually on desktop and
mobile. Iterate until the behavior holds. When the change is
stable, get one independent review from the other company's strongest model:
in Claude Code, run Astra through Codex; in Codex, run the latest Opus through Claude. Fix findings, rerun affected checks and
record evidence on the PR. Respect explicit holds, resolve existing review
threads and merge the tested head once its required checks pass.

Keep large releases draft through integration and visual testing. Explain
the scope in the PR. Use `deep-review` for large releases and `major-infra` for
major infrastructure. These labels mark required reviews, never optional
ones. Check **Deep review** and the merge queue before merging.

## Blast PR reviews

Use this policy across Blast repositories, branches and worktrees. It replaces
older Blast instructions about when to request CodeRabbit. Fetch the target
branch and read its AGENTS.md. Preserve tests, required checks, independent
reviews and holds.
Test first and verify visible changes in the browser. Then get one independent
local review of the finished change from the other company's strongest model:
in Claude Code, run Astra through the Codex CLI; in Codex, run the latest Opus (5.6
today) through the Claude CLI. A different model catches what yours misses, so never use your own
company's model instead. Give it the diff, not your conclusions, and confirm which
model answered. If you are that reviewer, answer directly and start no other
review. Fix findings, rerun affected checks and merge only when authorized
and green. If that model cannot run, report the review as pending and ask Jose.
Never invoke Fable without explicit user approval for this task.

CodeRabbit is a second reviewer for complex code, on top of the local review:

- **Required** before merging a large release or release-scale integration
  (including large dev-to-main merges), or a major infrastructure change
  such as replacing ingestion, rewriting settlement across services or migrating
  live state with broad rollback risk. Keep any stricter required gate.
- **Ask once when the code is complex**: trading behavior, wallet access, signing
  or transaction execution, smart contracts, concurrency, migrations, and
  significant backend or database behavior. Judge the behavior, not the size of
  the diff.
- **Skip** simple code: cosmetic UI, copy, docs, routine fixes and other low-risk work.
  Never book a slot or wait for the bot on these PRs.

Keep PRs draft during iteration. Where automatic review is enabled, include
`@coderabbitai ignore` in the description from creation through merge to
suppress automatic runs. Use manual requests only.

**Shared budget.** Aim for 45–50 review events per rolling seven days across
all repos using the same developer seat. Check [Review Usage](https://app.coderabbit.ai/dashboard/review-capacity)
before requesting. Use the rolling count under Refill rate and recent events,
including repeats. Reserve the last five for required reviews. At 45 or more,
or if usage is unknown, defer optional requests and proceed with the local review
and normal checks. Required gates still apply above target. Never enable or accept
paid overages. Above 300 selected files after filters, split required changes
and skip optional requests.

**One owner per PR.** Only the chat that opened the PR or its explicitly
designated successor may request review. Record a unique owner and any handoff
in the PR description before requesting. If ownership is unclear, stop requests. Before each
request, finish testing and the local review's fixes, freeze pushes, then re-read the live
head SHA, PR comments, reviews, threads and checks. Reuse automatic, pending
or completed work. If a request may already have landed, reconcile it first.

Request `@coderabbitai full review` once on a stable, ready head only if
unreviewed. Record the SHA and request link in the PR. Never repeat a pending
or completed request, retry on a timer, or request again just because CI ran,
the branch rebased or a new commit landed. Batch findings into one push and
retest. For optional reviews, verify the fixes and stop. For a required
gate, request one follow-up only if the final SHA changed and still needs
review. If another round is needed, hold that PR and escalate before spending
more. For an explicitly rate-limited request that never ran, only the owner
may retry a required review once after the stated wait and a fresh status
check. If still blocked, hold and escalate.

Resolve findings and check the latest result per job. Required reviews need
a substantive CodeRabbit review on the final SHA. A skip, green check alone,
thread reply or outstanding change request cannot clear the gate. While
blocked, hold only that PR and continue unrelated work.
