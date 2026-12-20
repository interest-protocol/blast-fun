# Working in Blast

## Frontend design

**Design for a one-second read.** Before coding, name the one thing the
trader came to see or do. Give it the most space and visual priority.
Decide what they should see second and third.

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

## Before changing behavior

- **Simplicity.** Start with the framework, an existing project helper, or an
  installed library. Before adding a custom hook or wrapper, name the concrete
  behavior those options miss. For a framework workaround, record what would
  let us delete it and how to check that behavior. Reuse the established
  implementation for the same behavior across routes and product versions.
  Treat deviations as bugs unless an explicit product decision calls for them.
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
  the local target and result in the PR.

Target `dev` with feature work; `dev` reaches `main` only through the release PR
([branches](README.md#branches-and-checks)). Use the
[contributor checks](README.md#check-a-change) to verify the affected workspace.
CI runs only some database integration suites, so run the affected workspace's
`npm run test:integration` locally when a change touches the rest; the real
Rust reader, populated-reader and analytics warehouse suites have their own
commands ([branches and checks](README.md#branches-and-checks)).

## PR reviews

Run affected tests and verify user-facing changes visually on desktop and
mobile. Iterate until the behavior holds. Get one independent Fable or Astra
review when the change is stable. Fix findings, rerun affected checks and
record evidence on the PR. Respect explicit holds, resolve existing review
threads and merge the tested head once its required checks pass.

**Routine PRs into `dev`** never request, schedule, retry or wait for CodeRabbit.
This includes large features, server, core, workers, migrations and money paths.
Remove obsolete `deep-review` labels on these PRs. Keep testing and fixing even
if the bot is unavailable. The same applies to small releases, subject to
GitHub's required checks. Major infrastructure changes in blast-infra follow
that repository's review policy.

**Large `dev` → `main` releases and major infrastructure changes** also require
CodeRabbit before merge. Mark a large release with `deep-review` or
a major infrastructure change with `major-infra` and explain the scope
(e.g. multiple product areas shipping together or replacing a shared data
pipeline). The label records the decision. It does not start a review.
Keep the release draft through integration and visual testing.

1. Check the [file limits](https://docs.coderabbit.ai/management/plans) before
   requesting review. More than 500 selected files cannot be reviewed in one
   pass. Split oversized changes into reviewable releases before requesting
   review. Preserve the release hold and all changes. Retrying cannot fix size.
2. On the stable, ready PR, one owner requests `@coderabbitai full review` once.
   The [rolling allowance](https://docs.coderabbit.ai/management/rate-limits)
   is shared with blast-infra. If limited, hold only this PR, follow the bot's
   availability notice and continue other work. Never loop or enable overages.
3. Before queueing, verify a substantive review by `coderabbitai[bot]` on
   the final SHA and resolve its findings. A skipped status or a reply in a
   thread is insufficient. Batch fixes before requesting a changed head.
   Check **Deep review** as well as the required checks and merge queue.
