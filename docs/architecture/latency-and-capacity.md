# Latency and capacity for 10,000 simultaneous users

This is the workload and delivery policy for the next architecture checkpoint.
It does not establish hosted capacity or authorize deployment. Ingestion and
combined ingestion/read acceptance remain blocked pending coordinator decision.

## Deliver changes according to the data

| Data | Delivery | Authoritative answer |
| --- | --- | --- |
| New activity and presale lifecycle changes | Hints on the shared market socket while a tab has visible subscribers | Existing bounded feed, Happening and lifecycle reads |
| Feed pages, discovery rankings and public market summaries | Cacheable reads; hints trigger coalesced refreshes | Original producer checkpoint and clock |
| Wallet, portfolio and viewer state | Private reads on relevant lifecycle/catch-up signals and user actions | Existing authenticated, no-store reads |
| Trade quotes | Request/response while the trade view needs them; bounded busy recovery | Validated route and fullnode results |
| Financial actions and balances used for a transaction | Explicit authenticated operation and subsequent authoritative read | Existing financial rules and chain state |

Hints never supply balances, quote prices or financial state. One exception,
cue only, never data: a priced buy or sell hint's quote amount and dollar value
draw Home's passing trade pop on the coin's row without a Home list read. The pop
is never a balance, a price or an input to a trade; a priced trade's rank, volume
and counts wait for the thirty-second poll, and prices keep moving rows through
the price stream. Every other hint still triggers a read. Hidden tabs own
no hint connection or retry timer. A hidden tab keeps a socket that watches
pools or prices (a coin chart, Home) for fifteen seconds, so a quick return
costs no ticket or reconnect; screens still run their catch-up read, since
hints are not delivered while hidden. A hints-only socket closes at once. A process fans out one upstream subscription;
its clients share one heartbeat timer. Each client retains its own deadline,
backpressure limit and cancellation ownership.

Keep the five-second minimum between freshness reads and the thirty-second
visible polling fallback. Public discovery permits ten seconds of edge freshness
and twenty seconds of stale revalidation; private answers retain no-store.
Home's board read polls at that thirty seconds whenever its tab is visible, not
only when its lane stream is down: the row's server-decided fields do not
stream, so `hot` would otherwise freeze at the moment the tab opened. The
cadence is the one this page already allows, so the limits are unchanged; what
changed is that for Home it is the normal case rather than a fallback. From
10,000 visible tabs that is about 333 browser requests/s to
`/api/app/home`, served by the edge at ten seconds of freshness, so origin
builds stay at roughly one per window per ten seconds per edge region
(unmeasured).
The service health answer is shared for at most five seconds since it was
checked: by the process, then by the edge for what is left less one second for
the trip (no stale revalidation, nothing kept in the browser). Its
fifteen-second visible poll from 10,000 tabs is about 667 browser requests/s.
Function and backend requests fall from the same 667/s to short bursts per edge
region every few seconds (unmeasured; an answer more than three seconds old is
not shared); the infra probe stays at one per process every five seconds at most.
This policy deliberately does **not** promise three-second fresh discovery.
Lifecycle query invalidation already spreads requests over up to one second.
Changing these limits needs an explicit freshness/cost decision and matching
assertions; a source optimization must not silently change them.

`refresh_completed` measures refresh completion with freshness unverified.
Neither a successful HTTP answer nor the next animation frame proves that a
particular hinted update reached the screen. Verify that separately with a known
committed activity/lifecycle update, its returned data and a browser observation.
The sampled, capped analytics stream cannot supply exhaustive counts or unbiased
population percentiles.

## Size the whole topology

Use connected **visible subscribed tabs**, including multiple tabs per person,
for stream demand. Use route frequency for request demand. For example, two
thirty-second polls from 10,000 visible tabs produce about 667 browser requests/s
before hints, navigation and quotes; edge hits determine origin demand.

The backend defaults to 200 connected hint streams per process and permits at
most 1,024. The existing partner-capacity contract permits at most 32 **API**
replicas. A separate hints role has its own maximum of 32 replicas and never
participates in partner reservations. Production sets the per-process limit with
`BLAST_BACKEND_MAX_HINT_STREAMS`, equal to `hints.maxHintStreams` in the fleet
envelope.

For a selected process stream limit `C`, replica count `R`, and planned maximum
utilization `U`, require `(R - 1) × C × U >= visibleSubscribedTabs` to reserve one
process failure, then verify actual routing skew.

### Measured hints process, 2026-12-02

`apps/backend-api/test/live-prices.load.ts` runs one hints live socket and relay
in a systemd scope with a Render plan's CPU and memory limits, on loopback. Each
tab follows 20 price coins (one `prices` frame a second) and 2 of 32 pools (one
lifecycle hint per pool a second). The planned shared Home lane feed is modelled
as one shared text per tick sent to every socket, closed once 64 KiB is queued:
a desktop tab gets 6 frames of 16 KiB a second, a phone tab 2. Tabs that stop
reading connect over a 1,460-byte MSS, like an internet path. All rows ran on the
starter plan's limits (0.5 CPU, 512 MB); the 1,024 desktop and stuck-tab rows for
60 s, the 512 and phone rows for 20 s. Run, for example:
`LOAD_POOL_HZ=1 LOAD_LANE_HZ=6 LOAD_CPU_QUOTA=50% LOAD_MEMORY_MAX=512M bun test/live-prices.load.ts 1024 60`,
and add `LOAD_SLOW=512` with 512 tabs for the stuck-tab row.

| Tabs | Lane | CPU (one core) | Peak memory | Lag p50 / p95 |
| ---: | --- | ---: | ---: | ---: |
| 512 | desktop | 15% | 83 MiB | 21 / 50 ms |
| 1,024 | desktop | 24% | 128 MiB | 34 / 88 ms |
| 1,024 | phone | 18% | 119 MiB | 34 / 103 ms |
| 768 + 256 that stop reading | desktop | 18% | 149 MiB, 28 MiB of it socket buffers | 26 / 64 ms |
| 512 + 512 that stop reading | desktop | 13% | 190 MiB, 51 MiB of it socket buffers | 20 / 45 ms |

A tab that stops reading is closed once its 64 KiB relay queue fills. That
queue only grows after the kernel send buffer is full, and the kernel keeps the
unsent bytes for a while after the close: about 110 KiB per stuck tab at a
1,460-byte MSS and this feed rate. The buffer follows the segment size and the
send rate, so it grows if lane frames get bigger or faster: re-measure then. On
loopback, whose 64 KiB segments make the kernel size the buffer near 2.5 MiB,
the same test needed over 1 GiB. The hop from Render's proxy to the process is
not measured. A network card's segments are at most about 9 KiB, which sizes the
buffer near 384 KiB per stuck tab: 512 stuck tabs would then hold about 192 MiB,
and the process would peak near 330 MiB, still under the starter plan's 512 MB.
After deploy, `ss -tmi` on a hints instance shows the real MSS and buffer.

Production stays at **7 hints processes on the starter plan at 512 streams
each** until real use needs more (Jose, 2026-12-02: no extra spend before the
need): 6 × 512 × 0.8 = 2,457 streams after one process fails. Grow in this
order, each step only when `backend.live_sockets` shows the need:

1. Raise `BLAST_BACKEND_MAX_HINT_STREAMS` to 1,024 on the same 7 processes (no
   cost; measured above): 6 × 1,024 × 0.8 = 4,915 streams after one failure.
2. Add starter processes: 10,000 tabs needs 14 at 1,024
   (13 × 1,024 × 0.8 = 10,649), plus the 20-stream legacy reserve.

Each step changes the cap, `hints.replicas`/`hints.maxHintStreams` in
`BLAST_BACKEND_FLEET_CONFIG` on both services, and the instance count together;
a cap that differs from the envelope stops new processes at startup. At 1,024 a
process uses about half its CPU quota and a quarter of its memory, so CPU is
the tighter bound. If live CPU or memory stays above 70% of the plan, move to a
larger plan before raising the cap: an OOM kill drops every tab on that process.
Render autoscaling is not used: it scales on CPU or memory, and a process
reaches its stream cap at about half its CPU, so it would not add instances when
sockets run out.

Each hints process logs `backend.live_sockets` once a minute with `sockets`,
`addresses` and `limit`. Sum the latest line per instance for fleet use; keep
it under 70% of instances × limit. The count is close, not exact: it includes
sockets still being admitted and leaves out legacy relay clients.

The sizing above counts stream slots only. Raising the stream cap does not raise
the per-process topic tables: each process holds at most 64 pool topics and 128
price coins (`MARKET_STREAM_BUDGET`), and a socket that needs a 65th pool is
refused 4503 and retries on a new ticket 1–9 s later. Home tabs follow price
coins from the shared first page, so they fit. Coin-page tabs each add up to 2
pools: if about 30% of 1,024 tabs are on coin pages, a process can be asked for
more than 64 distinct pools whenever traffic spreads over many coins. This limit
predates this sizing and is unmeasured at 10,000 tabs; the topic tables belong to
the stream relay's own work and are not changed here.

Not measured: losing one process drops all its tabs (up to its cap), which reconnect to the
others and mint new tickets at once; during a deploy old and new processes
overlap, so up to twice the reader sockets and Redis clients (14 and 28 at 7 processes) are open together and
the reader's fan-out doubles for that window.

Loopback has no proxy, TLS or real network; Render's edge and the reader's
upstream rate are not measured here. Re-run the script when frame sizes or rates
change, and check `backend.live_sockets` and Render memory after each change.

API processes own database/Redis clients, partner reservations, ordinary work
and quote workers. A hints-only process owns quota/replay Redis clients and at
most one infra subscription, with no database pool or quote worker. Budget both
roles alongside writers, admin and recovery work. Do not multiply API processes
or raise limits merely to make stream-count arithmetic pass.

## Run hints independently

The existing API command remains `bun run src/main.ts`. The separate command
`bun run src/hints-main.ts` (package script `start:hints`) reuses the existing
transport, signed proof, replay burn, quota identity, stream permits, backpressure
and drain. Only the exact GET/HEAD `social.activity.hints` contract is allowed;
other private contracts are refused before body work, replay or business dispatch.
There is no partner recognition/recovery, general private owner, quote handler,
cron or operator handler in this role. Shared inert SQL helper definitions may
be imported through existing rate-limit helpers; no pool is constructed.

Use `apps/backend-api/hints.env.example` as the clean process environment.
Keep its dedicated `BLAST_BACKEND_HINTS_GATEWAY_SECRET` out of the main API
process, and omit main API, SQL, partner and operator credentials from hints.
The frontend holds the separate hints secret and `BLAST_BACKEND_HINTS_ORIGIN`.
Only the exact hints contract selects that pair. An incomplete/invalid pair
fails closed; it never falls back to the API host or API secret. With neither
new variable set, the existing routing remains compatible. Redirects remain
manual and the existing signed origin/IP/namespace and nonce rules apply.

Startup checks infra URL/key configuration without opening an upstream socket.
Readiness probes only quota and replay Redis; it does not certify a live infra
handshake or SQL health. Streams still validate the existing infra handshake.
Process drain cancels owned streams and closes its Redis clients within the
existing finite deadline. No new cache exists. A quote asks the Cetus
aggregator with a plain `fetch` on the main thread (`cetus-route.ts`); the
private quote lane bounds how many run at once.

## Validate a declared fleet envelope

Set the same `BLAST_BACKEND_FLEET_CONFIG` JSON in both roles. It is required
by hints startup; legacy API startup without it remains compatible and makes
no claim about a checked two-role fleet. API startup with an envelope checks
its actual pool sizes, ordinary in-flight setting, cache/reporting configuration
and existing partner replica allowance. Hints startup checks its actual stream
cap. Each returns a stable envelope fingerprint for configuration comparison.

The envelope has `evidence` (a reference, not an assertion of measured capacity),
`visibleSubscribedTabs`, `utilizationPercent`, `api`, `hints`, `reserved` and
`ceilings`. `api` contains `replicas`, `primaryPoolMax`, `replicaPoolMax`,
`maxInflight`, `cacheRedis` and `defillama`; `hints` contains `replicas` and
`maxHintStreams`. Both resource objects use these exact keys:

| Resource key | Demand derived from role settings |
| --- | --- |
| `primaryClients` | API replicas × (primary max + auth 2 + verifier 2 + reporting allowance) |
| `replicaClients` | API replicas × (replica max + reporting allowance) |
| `reportingClients` | API replicas × reporting allowance (2 when configured, otherwise 0) |
| `quotaRedisClients` | 2 × (API replicas + hints replicas), for quota and replay |
| `cacheRedisClients` | API replicas when cache Redis is configured, otherwise 0 |
| `infraHintSockets` | Hints replicas × (1 + market stream enabled): only hints processes hold engine sockets |
| `quoteWorkers` | API replicas × the existing two-worker executor limit |

Reporting may alias the primary, replica or another database, so its two
connections are conservatively charged to all three database ceilings. These
are client ceilings, not a claim about PgBouncer backend concurrency or database
CPU. The `reserved` counts cover external processes, deployment overlap,
recovery and other consumers; each derived demand plus reserve must fit its
explicit `ceilings` value. The caller supplies reviewed ceilings; no provider
limit is discovered or invented. Stream arithmetic must also cover the declared
visible tabs after losing one hints process at the chosen utilization.

The synthetic test fixture demonstrates 4 API + 26 hints processes at the
512-stream setting and 80% utilization: 10,240 streams after one hints
process fails, 56 primary/40 replica clients, 60 quota/replay clients, 30 possible
infra hint sockets and 8 quote workers before external reserves. This is a
test of arithmetic; the deployed fleet is 7 × 512, stated above.
Hints replicas never multiply SQL pools, quote workers or partner reservations.

This validation cannot discover the actual number of running processes, enforce
an orchestrator's replica maximum, verify declared provider ceilings, detect
different JSON deployed to another process, or prove CPU/RSS/transaction/RPS
capacity. Operators must check the deployed counts, configuration fingerprints,
external reserves and provider limits. Hosted measurements remain required.

## Keep exact SQL while reducing sort width

Top-coins uses one materialized, unique coin-to-bigint mapping internally.
Distinct account counts group by the smaller key, then map back to unchanged
coin identities, null/zero rules and ranking. On one local 64-coin fixture,
three alternating pairs reduced median execution from 360.571 to 156.490 ms
and temporary blocks from 837 read/839 written to zero, with unchanged
`work_mem`. Sort width fell from 95 to 24 bytes. The one-eligible-coin median
increased from 79.780 to 105.267 ms; this is a disclosed growth-workload tradeoff,
not a universal speedup. Exact aggregate cost and sparse feed scanning still
depend on source data size. No index, maintained projection or ingestion change
was introduced.

## Evidence required before a capacity claim

Record the exact activity mix, subscribed tabs, quote/exact-out frequency,
dataset size, launch flags, topology, effective limits and target percentiles.
Measure browser and origin demand separately, including cache hits/misses/age,
per-process streams and reconnects, actual database connections and pool waits.

On the intended hosted topology, run one agreed steady phase at 10,000 users,
one correlated hint/visibility-return burst, and bounded quote overload/recovery.
Include a process drain/failure and slow consumers. Capture route percentiles,
errors/refusals, verified update visibility, CPU/event-loop delay, RSS and
database/Redis work. Record load-generator limits and observation loss.

Use representative SQL plans and matched-RTT profiles to choose further query
or quote changes. Local fixtures can prove result equality and removed
work; they cannot establish hosted tail latency or capacity. Retain the existing
physical gate failure and outstanding release evidence independently of any
architecture score.
