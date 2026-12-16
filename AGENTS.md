# Working in Blast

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
- **Scale.** For endpoints and calls between browsers, servers, Sui nodes and
  third parties, follow [latency and capacity](docs/architecture/latency-and-capacity.md)
  for 10,000 visible tabs. Compute display estimates in the browser and perform
  authoritative work once per committed action. Debounce input, honor freshness
  limits, and cache and coalesce shared reads. Configure concurrency limits
  through the environment. In the PR, report added browser and origin requests
  per second and state how each limit was measured or mark it as unmeasured.
- **Product.** For launch creation, discovery, ranking, creator identity or
  post-graduation UX, read the [product decisions](docs/product/grill-me-and-explainable-discovery.md).
- **UI.** For user-facing UI or CSS changes and reviews, follow the
  [web guidance](apps/web/AGENTS.md#interface-quality).
  New and substantially changed screens must pass the Blast UI skill's
  [competitive benchmark and readability gate](.claude/skills/blast-ui/SKILL.md#competitive-benchmark-gate)
  using real app components and data before release.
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
mobile. Iterate until the behavior holds. Get one independent Fable or Astra
review when the change is stable. Fix findings, rerun affected checks and
record evidence on the PR. Respect explicit holds, resolve existing review
threads and merge the tested head once its required checks pass.

**Routine PRs into `dev` and API-only PRs into `main`** never request, schedule, retry or wait for CodeRabbit.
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
