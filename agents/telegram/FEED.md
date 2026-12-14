# Telegram market feed

## Use the existing Blast Infra stream

The existing writer supports signed version 2 market observations for the private bot through its gateway. The Telegram worker consumes that same envelope. Enable a separate market-only copy on a writer release that supports `TELEGRAM_MARKET_FEED_URL`. Keep the original `LAUNCH_FEED_URLS`, `MARKET_FEED_URL`, recipients and credentials intact. Adding another URL to the original list would violate the signed publisher's one-recipient check.

1. Start one [Telegram worker](../../scripts/telegram-bot.ts) with the settings below. It listens only on loopback. Missing all three settings disables the listener. Invalid partial configuration prevents startup.
2. Route the exact POST path `/internal/telegram/market` from a restricted HTTPS ingress to the worker’s loopback port. Preserve the bearer and body. Disable header and body logging. Avoid redirects and do not expose the port.
3. Set the three dedicated writer settings via secret management and follow the existing writer rollout procedure. The original signed publisher must already be enabled. Both credentials must differ from each other and from both original secrets.
4. Verify HTTP 202 responses, advancing checkpoint numbers, worker health and uninterrupted primary delivery. Confirm a watch can receive an eligible event. A successful POST proves receipt only. Remove the optional writer settings on a normal rollout to stop the copy.

| Worker setting | Writer setting | Meaning |
| --- | --- | --- |
| `BLAST_TELEGRAM_MARKET_PORT` | `TELEGRAM_MARKET_FEED_URL` | Worker uses a local TCP port. Writer uses the dedicated HTTPS ingress on a different hostname with the exact path above, no user info, query or fragment. |
| `BLAST_TELEGRAM_MARKET_TOKEN` | `TELEGRAM_MARKET_FEED_TOKEN` | Same dedicated high-entropy bearer on both ends, 32–4096 visible ASCII characters |
| `BLAST_TELEGRAM_MARKET_SIGNING_KEY` | `TELEGRAM_MARKET_FEED_SIGNING_KEY` | Same independent random 64-character hexadecimal HMAC secret, used as UTF-8 bytes |

The writer offers each live checkpoint to a separate four-slot queue and HTTP client for each recipient. The Telegram destination gets no launch-only envelopes. Credentials, queues and failures are isolated. A full queue or a failed two-second POST can lose a frame. Quiet checkpoints still advance the watermark. The [receiver](../../packages/server/src/modules/social/telegram/signals/source.ts) authenticates the bearer and HMAC before parsing the inner frame, rejects stale or replayed checkpoints, and reports missing or incomplete coverage to the signal engine. Gaps reset rolling windows. See [market signals](README.md#market-signals) for the supported events and alert limits.

## Check delivery and recovery

The enabled listener emits `telegram.market.coverage` every minute and once after pending writes drain on shutdown. The counts reset after each report. The last checkpoint survives across reports in the same process.

| Field | Interpretation |
| --- | --- |
| `accepted` | Signed v2 checkpoints the signal engine finished processing, including quiet checkpoints. A recovered write can advance two checkpoints in one request. |
| `missing` | Skipped checkpoint numbers between successive commits. The first commit establishes a baseline. No estimate spans a restart. |
| `incomplete` | Accepted frames with incomplete source or projected event coverage. |
| `failures` | Failed attempts to process a projected batch, including failures later recovered. Invalid requests never enter this count. |
| `lastCheckpoint`, `ageMs` | Last committed number and time since its chain timestamp. Both are null before the first commit. A negative age indicates clock skew. |

Investigate a rising age, a missing report or any loss of coverage before relying on alerts. Check the writer for dropped offers and failed requests. Verify actual Telegram delivery separately.

After an ambiguous write, the listener keeps one projected frame in memory. An exact retry or the next valid checkpoint retries that frame while it is fresh. Conflicting replacements and rewinds receive 409. Database uniqueness prevents duplicate jobs. After 15 seconds a newer frame starts a new window. A stale signal cannot start a paper schedule, even if it expired while waiting for the account lock. A conditional schedule that expired before its first tick waits for a new qualifying signal. Existing schedules keep their original intervals.

## Local verification

Exercise the signed path with fixtures from the repository root with dependencies installed.

```sh
node --import ./scripts/register-runtime-types.mjs --experimental-strip-types --test packages/server/src/modules/social/telegram/signals/{feed,source,listener}.test.ts
```

## Optional independent fullnode fallback

Keep the [standalone observer](../../scripts/telegram-feed.ts) off when the existing writer supplies this listener. Never run two publishers against the same receiver. This fallback uses a separate Sui subscription and can consume provider quota. It requires no bot token, database connection, Privy access or wallet keys.

From the repository root with the workspace dependencies installed, run

```sh
node scripts/telegram-feed.ts --check
```

This default mode reads the public fullnode without deployment settings, stops after three consecutive checkpoints or a 12-second deadline and prints aggregate counts. Zero events is a valid quiet window. The check never contacts the bot.

For a separately authorized fallback, give the observer the same three worker settings. An optional `PRESALE_SUI_GRPC_URL` selects a trusted HTTPS node that supports checkpoint subscriptions and unary reads, defaulting to the public fullnode. With the writer copy disabled and the worker running, start one process in the same loopback network namespace.

```sh
node scripts/telegram-feed.ts --relay
```

The only delivery target is `POST http://127.0.0.1:<port>/internal/telegram/market`. Redirects are rejected. Only HTTP 202 acknowledges a delivery. HTTP 503 gets one retry while the checkpoint is fresh. Each POST has a two-second deadline. Look for `telegram_feed_accepted` on first acceptance and roughly every 30 seconds. Monitor checkpoint progress and `telegram_feed_reconnecting`. A successful HTTP response confirms receipt, not alert delivery. Stop with SIGINT or SIGTERM. To disable the listener, remove all three pilot settings and restart the worker.

### Fullnode fallback coverage

The [committed reader](https://github.com/interest-protocol/blast-infra/blob/49c326cf7c331d9b15b88bc92297a7c8ac519719/docs/api.md#websocket) supports authenticated Blast replay. Its topics do not establish complete SuiPump and Popular coverage per checkpoint. The fallback reads original checkpoint evidence without connecting to any private market receiver.

- The trusted HTTPS node supplies the chain evidence. The observer checks mainnet identity, cursor, timestamp, adjacent checkpoint links, contents digest, transaction order, effects and event digest agreement. It does not independently verify validator signatures. HMAC authenticates the local relay.
- Only successful transactions from the [supported origins](../../packages/server/src/modules/social/telegram/signals/feed-frame.ts) enter the frame. The receiver decodes the original BCS bytes and filters for native SUI curves. See [market signals](README.md#market-signals) for per-pad limits. No swap or trading request originates here.
- The observer rotates subscriptions at 24 seconds, reconnects after five idle seconds and caps each gRPC response at 64 MiB. It attempts ordered repairs of up to four missing checkpoints with a shared 2.2-second read deadline. It skips stale evidence beyond the live window. A larger or unresolved jump remains visible to the receiver.
- Every checkpoint includes a sequence number, even when quiet. An envelope exceeding 1 MiB is sent as incomplete with no partial rows. A gap resets rolling windows. Restart begins at the live head without durable backfill. Missed observations can mean missed alerts.

### Evidence from fallback read-only checks

The public mainnet stream delivered checkpoints 355935040 through 355935155 in order, including one reconnect and no matching events. Separate historical reads selected and decoded these events without forwarding them.

| Venue | Creation checkpoint | Trade checkpoint |
| --- | --- | --- |
| Blast | 355548610 | 355844240 buy |
| SuiPump | 354908113 | 355934807 buy |
| Popular | 354154328 | 355837249 sell |

Local tests exercise a gRPC fixture through the relay signature and receiver. These checks do not establish hosted delivery or sustained production capacity.
