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

Either Fable or Astra must review every PR.

CodeRabbit is a second reviewer we ask for, not an automatic one. One seat covers
this repository and blast-infra, and its hourly allowance shrinks with the reviews
spent in a rolling seven days — 10 an hour while we stay under 50 a week, 1 an hour
past 80 — so spend it where a bug costs money.

Ask for it when the PR touches `packages/server`, `packages/core`, `apps/workers`,
a database migration, or a money path (sponsor, launch, bridge, trading), and on
any PR over about 400 changed lines. Put the `deep-review` label on the PR, or type
`@coderabbitai full review` once the head is final — any push while that review
runs cancels it, so ask when you are done pushing. Never ask again after each fix:
one review for the finished branch, a second only if the fix round changes it.

Do not ask on anything smaller — web UI, CSS, copy, docs, config, the registry.
Those merge on the gates and the model review.

When you did ask, CodeRabbit has to agree before you queue: fix every CodeRabbit
thread, or answer it in the thread with the reason it stays, and check that its
newest real review names the head commit. The check alone proves nothing — it
reads skipped, and still passes, when no review ran:

```bash
gh api --paginate repos/interest-protocol/blast-fun/pulls/<n>/reviews \
  --jq '.[] | select(.user.login == "coderabbitai[bot]") | select((.body|length) > 800) | "\(.submitted_at) \(.commit_id) \(.body|length)B"'
```

`--paginate` because GitHub returns 30 reviews a page, the exact login because
anyone with read access can file a review and a look-alike account would pass a
substring match, and the length filter because CodeRabbit files near-empty review
records when it answers a thread. The
last line must name the head commit; anything else means ask again and wait for
it. A PR whose only changed files are excluded by `path_filters` — a lock file on
its own — cannot be reviewed at all: say so in the PR and merge on the gates.
