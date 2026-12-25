# Live socket: wire protocol and operations

The browser's live market stream is one WebSocket to the hints process. The
why, the limits and the admission order live in the header of
`apps/backend-api/src/transport/live-socket.ts`; frames come from
`packages/server/src/modules/launchpad-market/stream-relay.ts`; the browser
side is `apps/web/src/lib/live-stream/live-socket-source.ts`. This page is the
contract between them and what an operator sets.

## Connect

1. The tab POSTs `/api/launchpad/market/ticket` (same origin,
   `apps/web/src/app/api/launchpad/market/ticket/route.ts`). A 204 means the
   socket is off: the tab polls and asks again later. Otherwise it gets a
   60-second, single-use ticket bound to the site origin
   (`packages/core/src/modules/launchpad-contract/live-ticket.ts`).
2. The tab opens `wss://<live host>/v1/socket?<market query>` with the
   subprotocols `blast-live.v1` and `blast-ticket.<ticket>`. The query is the
   market stream query (`packages/core/src/modules/launchpad-contract/market-stream.ts`)
   plus `resume=<pool>~<cursor>`, once per subscribed pool.
3. Each message is one SSE event block: `event: <name>\ndata: <json>\n\n`.
   The first is `status` `{"state":"connecting"}`; the relay's `hello` says
   which optional features it serves (`discovery`, `home_lanes`, and so on).

## Close codes

Before the upgrade the socket answers 403 for a wrong `Origin` or `Host`, a
missing `blast-live.v1` subprotocol, or a client address the trusted proxy did
not attest, and 503 with `Retry-After: 5` while the process drains. Every later
refusal opens, sends
`event: close` with `{"code":…}`, then closes with that code.

| Code | Meaning |
| --- | --- |
| 1000 | Socket lifetime ended (30 to 60 minutes); reconnect with a new ticket |
| 1008 | Bad client message |
| 1012 | Instance draining |
| 4400 | Bad query or resume |
| 4401 | Bad, expired or reused ticket |
| 4408 | Slow reader: its send queue overflowed |
| 4429 | Per-address limit |
| 4503 | Process full, or Redis down |

How long the browser waits after each code is in `live-socket-source.ts`.

## Client messages

- `{"op":"ping","t":<int>}`: at most 128 characters and one a second. Answer:
  `event: pong` `{"t","server_ms"}`.
- `{"op":"set","seq":<int>,"pools":[…],"price_coins":[…],"presale":<id>|null}`
  with optional `discovery`, `home_rank`, `home_lanes`, `trade_cues` and
  `swap_coin`: replaces everything the socket streams (an omitted option is
  off). It never changes `activity`, which stays as the socket opened, so a
  tab that may later `set` a presale opens with `activity=true`; without it the
  socket gets presale frames but no `presale_checkpoint` hint. At most 8 KiB and 10 a minute. Send `discovery` or `home_lanes` only
  after the `hello` advertises them. Answer: `event: set` with
  `{"seq","ok":true,"held"}` or `{"seq","ok":false,"reason","retry_ms","held"}`,
  where `reason` is `rate`, `per_ip`, `churn`, `busy` or `coin`. `coin` refuses
  only the `swap_coin`, which this server does not list yet: the rest of the set
  streams, and the browser asks again after `retry_ms`. A refusal keeps the
  socket open and `held` is what it streams now, except that the next `set` past the
  rate, with no `set` under the rate in between, closes 1008.

Anything else, binary frames included, closes 1008.

## Status events

`event: status` reports stream health without closing the socket:

- `{"state":"recovering","pool_key"}`: one pool lost its fence and is being
  subscribed again; `live` with a new fence follows. A fence carries the pool's
  `opening_round`, if it has one.
- `{"state":"unavailable","pool_key"}`: the reader does not know the pool; the
  relay asks again every minute.
- `{"state":"recovering"}` with no pool: the upstream is reconnecting.
- `{"state":"late"}`: no market progress for 5 to 9 s. Prices may stay, marked as
  delayed. A client that does not know the word ignores it.
- `{"state":"stale"}`: no market progress for 30 to 34 s: like `late`, judged at
  each 4 s heartbeat.
- `{"state":"fresh"}`: progress again after `late` or `stale`, or the upstream is
  back. A `late` or `stale` straight after it means it came back no further on.

## Operator settings

- `BLAST_LIVE_SOCKET_URL` (web, `apps/web/.env.example`) is the kill switch.
  Unset, the ticket route answers 204 and every tab polls. Because sockets
  close within an hour, unsetting it or rotating the secret reaches every
  socket within an hour.
- `BLAST_BACKEND_HINTS_GATEWAY_SECRET` signs tickets; the web app and the
  hints process must share it, and it must differ from the API secret.
- Hints process settings, including `BLAST_BACKEND_MAX_HINT_STREAMS`,
  `BLAST_HOME_LANES_STREAM_ENABLED` and `BLAST_BACKEND_TRUSTED_PROXY_CIDRS`,
  are in `apps/backend-api/hints.env.example`. Sizing is in
  [latency and capacity](latency-and-capacity.md). Each process logs
  `backend.live_sockets` once a minute.

## Local 10,000-tab rehearsal

Use an isolated PostgreSQL 16 at `127.0.0.1:55410` with database
`live_discover_run`, owner `live_load`, password `disposable-fixture` and
`shared_preload_libraries=pg_stat_statements`, and a disposable Valkey at
`127.0.0.1:55411`. The [reader fixture documentation](https://github.com/interest-protocol/blast-infra/tree/main/loadtest)
describes how to combine the pinned framework and reader migrations. Create
`blast_infra` and the `pg_stat_statements` extension, apply the roles and
migrations with `search_path=blast_infra`, then apply
`apps/backend-api/test/live-discovery-load.sql` as the local database owner.
Start the reader:

```sh
env -i PATH="$PATH" \
  DATABASE_READ_URL=postgres://live_load_reader:disposable-reader@127.0.0.1:55410/live_discover_run \
  INFRA_API_KEYS=local-fixture-only-live-socket-api-key \
  BLAST_DEPLOYMENT_FINGERPRINT=$(printf 'a%.0s' {1..64}) \
  READER_MAX_LAG_MS=120000 READER_WS_CONNECTIONS=32 HTTP_MAX_CONNECTIONS_PER_PEER=64 \
  /path/to/blast-infra read --listen-address 127.0.0.1:55412 --metrics-address 127.0.0.1:55413
```

Then, from this repository:

```sh
bun --no-env-file apps/backend-api/test/live-discovery.load.ts 10000 3600
```

It starts twelve loopback gateways and a ticket issuer on port 55414, with
6,000 Discover subscribers, 3,000 tabs on three busy pools and 1,000 on the
other seeded pools. Pass `1` as a third argument to put the 3,000 busy tabs on
one pool. It fails when a tab does not recover within 45 s or a fixture trade
is missing or duplicated, and flags socket receipt above 1 s at p95.
