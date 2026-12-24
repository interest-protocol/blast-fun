# Blast Telegram agent pilot

One official bot serves private chats. Blast checks the account and active Telegram grant before a request. Each grant maps to an isolated Cloudflare Agent using an opaque identifier. The Telegram process owns the database connection. Only the worker needs the OpenRouter key. The worker has no signing credentials.

| Try in a linked chat | What should happen |
| --- | --- |
| Explain slippage | The bot streams checked sentences as transient drafts, then sends one final reply. |
| /launches and /alerts | Browse live Blast launches paired with SUI and opt into new launch alerts. |
| /coin CAT, then “Buy it for 0.1 SUI” | Resolve an exact launch, show its curve price and preview a buy. Duplicate tickers require a choice. |
| /compare CAT 1 | Compare the Blast curve and Aftermath route for the same asset. The router may use the same Blast pool. |
| Quote 1 SUI of WAL | Resolve the curated mainnet type and show an Aftermath estimate. Use /quote with a full coin type for other assets. Unverified decimal scales display raw units. |
| Watch CAT | Choose the exact Blast launch, pick a signal, review and approve. Use /watchlist to add another signal or pause it. Older bookmarks remain under /saved. |
| Watch Blast and Popular | Choose one or more launchpads, then a signal common to all of them. |
| Watch Blast for 2 buyers at 100 SUI each in the first 10m | Each distinct wallet accumulates its own buys from verified trading open. |
| Watch CAT for volume up 10% in 5 minutes | Compare gross SUI volume in consecutive five-minute windows. |
| If CAT drops 10% in 5 minutes, buy 10 SUI every minute 6 times with 1% slippage | Start one six-step paper schedule on a qualifying crossing. No catch-up burst. |
| Limit sell 10 CAT at 0.1 SUI with 0.5% slippage | Require at least 1 SUI net from a full quote and enforce the tighter slippage floor. A miss remains pending for a new qualifying observation. |
| Sell 10 CAT at 2x from 0.1 SUI with 1% slippage | Review the explicit basis and a 0.2 SUI take-profit threshold. |
| Stop loss sell 10 CAT at 0.01 SUI with 1% slippage | Preview a market exit on a qualifying observation. A stop price cannot guarantee proceeds. |
| /history and /stopbuys | Read the ten most recent decisions or atomically pause active paper buys. Alert rules and sell plans remain unchanged. |
| Alert me when CAT drops below 0.00051 SUI | Review and approve a one-shot threshold. Checks run about once per minute. |
| Buy 1 SUI of CAT every day | Approve a recurring reminder with a fresh quote. Use /routines to stop it. No automatic purchases. |
| /wallet | Open the separate wallet settings on Blast. The bot never creates a wallet by itself. |
| /forget and /disconnect | Clear conversation context or revoke access. A revoked grant loses its routines and watchlist. |

## Boundaries for adding features

- [Telegram transport](../../packages/server/src/modules/social/telegram/bot-transport.ts) authenticates the bot and polls once. The queue orders work per sender with five pending requests per chat. Revocation has priority when a slot is available. A slow or saturated provider can delay it. Drafts are optional and throttled. The final message has its own grant check.
- [Desk](../../packages/server/src/modules/social/telegram/desk.ts) routes typed controls before model calls. The [assistant](../../packages/server/src/modules/social/telegram/assistant.ts) reserves usage once and validates a structured intent or streams an explanation using public evidence. The worker uses Effect to time-bound calls. Topic memory stores only approved labels from two turns and a short-lived launch selection. No raw transcript is stored by this agent.
- [Venue tools](../../packages/server/src/modules/social/telegram/venues/index.ts) run in process. Register each reviewed read adapter with strict input and output schemas, a fixed endpoint, a timeout and identity checks. Test malformed routes and unavailable providers. The model cannot install servers or submit transactions. The [Aftermath spot router](https://docs.aftermath.finance/for-developers/typescript-sdk/products/router) provides spot estimates through a local MCP tool.
- [Routine storage](../../packages/server/src/modules/social/telegram/routines/storage.ts) claims due work in PostgreSQL. Recheck eligibility and freshness before sending. A missed tick never causes catch-up trades. One-shot alerts are consumed before sending and can be missed if Telegram delivery fails. No model is needed for a threshold check.
- [Wallet provisioning](../../packages/server/src/modules/social/telegram/wallet/index.ts) requires explicit approval in a linked Privy session. Leave deposits disabled until live owner recovery and withdrawal are verified. No delegated signing or Sui allowance is enabled. Disconnect stops Blast access. Any future on-chain allowance needs its own revocation flow.

## Market signals

The [signal worker](../../packages/server/src/modules/social/telegram/signals/index.ts) runs in the single Telegram process. A private relay must provide ordered, signed Infra v2 mainnet market frames including empty checkpoints to `POST /internal/telegram/market` on loopback. Provision a separate authorized fan-out before enabling it. Keep the existing Infra receiver intact. The optional listener is off by default. Missing or partial settings never enable an unauthenticated listener.

| Signal | Blast | SuiPump | Popular |
| --- | --- | --- | --- |
| Creation, migration, native SUI buys and sells, rolling volume | Yes | Yes | Yes |
| Creator or curated wallet activity | Verified address only | Verified address only | Verified address only |
| Bonding and real reserve changes | Yes | Yes | No |
| Verified open, opening volume, distinct early buyers, spot changes | Yes | No | No |
| Full-size paper quote and scheduled previews | Live curves | No | No |

This is decoder and fixture coverage. Individual ticker searches use the recent Blast catalog, with full type and launch ID resolution available. External pad watches cover supported native SUI curve events. No migrated pool swaps or other quote assets are implied. Tracked wallets use an operator-supplied list without a performance claim. The first 10 minutes exclude the endpoint. Blast volume adds the SUI spent on buys and the SUI received on sells after quote fees, matching the trader amounts in Blast Infra. A sell adds volume even though it reduces net inflow. Buyer counts exclude known creators and require wallet attribution.

A checkpoint updates one bounded in-memory history per market. Missing frames reset windows. The first checkpoint and incomplete frames cannot start new paper actions. Restart does not backfill a gap. A saved watch can miss alerts while waiting for a feed. Postgres holds the rules, scheduled ticks, event evidence and results. Limit the pilot to one ordered receiver. There are ten active or paused plans per grant, five drafts, up to 50 pending alerts and ten reserved paper jobs. Large bursts can drop alerts. History retains recorded outcomes until disconnect, including skips. Telegram delivery is best effort after committing the receipt. An interrupted send can be missed. The delivery loop claims at most 16 jobs and waits one second between batches. Price misses stay in history without sending a notification on each tick.

Every plan uses an explicit maximum slippage of 0.01% through 10%. Paper results are indicative estimates without gas, wallet reservations or settlement. The optional auto-buy copies an eligible Blast watch into a separate one-shot plan for 1 SUI. Stopping the original watch does not stop that separate plan. Use /stopbuys to pause all entries. Read [Aftermath evidence and limits](AFTERMATH.md) before considering any external order integration.

## Verify locally

From the repository root with the repository's Node version and Docker available, install both lockfiles in a fresh checkout.

```sh
npm ci
cd agents/telegram
npm ci
npm run typecheck
npm test
npm run conversations
npm run journey
WRANGLER_SEND_METRICS=false npx wrangler deploy --dry-run --outdir=dist
```

The conversations test drives the poller, handler, desk and Miniflare with 20 and 50 simulated private chats. Each chat sends two messages. The first wave must reach a simulated streaming provider concurrently. Telegram and metering are local doubles. This checks isolation and message ordering. Hosted rate limits and throughput require separate tests.

The journey uses a disposable PostgreSQL database and Miniflare. It simulates Telegram updates, wallet identity, market responses, payment deposits and OpenRouter. It checks signed calls, restart, duplicate messages and deposits, trial expiry, paid model switching, streamed replies, settlement, rejection, a signed market fixture, replay rejection, guided approval, concurrent DCA wake-ups, a missed then matched limit, and cleanup after revocation. No real credentials or transactions are needed.

## Hosted pilot configuration

Public preview URLs and workers.dev are disabled. This checkout provisions no hostname or Access application. Use a dedicated staging hostname protected by [Cloudflare Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/). The only accepted route is HTTPS POST /v1/wake with no query string.

1. In a Zero Trust account, protect the staging hostname with one self-hosted application. Use **Service Auth** with an explicit allowlist of short-lived [service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/). Issue separate tokens for the poller, API and smoke runner. No Bypass, interactive login or all-service-token rules. Require a 403 for requests without a token.
2. Copy the application audience into the Worker configuration. The Worker checks Cloudflare's authenticated `ctx.access.aud` before verifying the HMAC. Missing or mismatched audiences fail closed. Do not put Static Assets or a Service Binding in this path. Neither forwards the authenticated context. Local Miniflare supplies a simulated audience.
3. Deploy the staging Worker with the SQLite Durable Object migration and bindings in wrangler.jsonc, configure secrets through a secret manager, then attach the protected [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/). Keep public previews disabled. Check the deployed revision, TLS and Access policy before any user traffic.

**Least privilege.** Scope setup tokens to the pilot account. Separate [Worker upload](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/update/) and [custom domain attachment](https://developers.cloudflare.com/api/workers/domains/methods/update/) with Workers Scripts Write from [Access administration](https://developers.cloudflare.com/fundamentals/api/reference/permissions/) with Access Apps and Policies Write and Access Service Tokens Write. If using a [zone route](https://developers.cloudflare.com/api/workers/routes/methods/create/) instead, limit Workers Routes Write to that zone. Do not give any runtime a management token. The Worker needs no bot, wallet, database, Privy or Access client credentials. Keep HTTP bodies, headers and generated text out of logs.

| Variable | Where | Value |
| --- | --- | --- |
| BLAST_AGENT_URL | Telegram process and API | https://HOST/v1/wake with a lowercase hostname |
| BLAST_AGENT_ACCESS_CLIENT_ID, BLAST_AGENT_ACCESS_CLIENT_SECRET | Telegram process and API | Matched Access service credentials for each process, separate from the HMAC secret |
| BLAST_AGENT_ACCESS_AUD | Worker only | Exact Access application audience tag |
| BLAST_AGENT_SECRET | Telegram poller and Worker only | Poller signing key for model calls, state and revocation. Generate 32 random bytes encoded as 64 lowercase hex characters. |
| BLAST_AGENT_REVOKE_SECRET | API and Worker only | Independent 32 random bytes encoded as 64 lowercase hex characters. Only the revoke command is permitted. |
| OPENROUTER_API_KEY | Worker only | Dedicated restricted key with a spending cap |
| BLAST_TELEGRAM_ENABLED, BLAST_TELEGRAM_CLIENT_ID, BLAST_TELEGRAM_BOT_USERNAME | Telegram process and API | Existing pilot settings for a dedicated bot |
| BLAST_TELEGRAM_TRIAL_IDS | Telegram process and API | Same comma-separated numeric Telegram IDs of invited friends. No invites by default. |
| BLAST_TELEGRAM_CONCURRENCY, BLAST_TELEGRAM_AI_CONCURRENCY | Telegram process | Default 20 each. Maximum 50 each. Size both against provider quotas. |
| BLAST_TELEGRAM_VENUE_CONCURRENCY | Telegram process | Default 8. Excess requests return unavailable. |
| BLAST_TELEGRAM_AI_WALLET | API and Telegram process | Default off. The poller reads a grant-bound public address for up to five minutes after the API verifies it. Refresh in Blast settings. |
| BLAST_TELEGRAM_AI_DEPOSITS | API only | Leave off until owner recovery is tested. The poller cannot display deposit instructions. |
| BLAST_TELEGRAM_MARKET_PORT | Telegram process | Optional loopback listener. Configure all three market settings together. |
| BLAST_TELEGRAM_MARKET_TOKEN | Telegram process | Same dedicated bearer as the Infra writer’s TELEGRAM_MARKET_FEED_TOKEN. See [market feed](FEED.md). |
| BLAST_TELEGRAM_MARKET_SIGNING_KEY | Telegram process | Same dedicated HMAC as the writer’s TELEGRAM_MARKET_FEED_SIGNING_KEY, 64 hex characters. Never reuse the first receiver’s credentials. |
| BLAST_TELEGRAM_SMART_WALLETS | Telegram process | Optional comma-separated canonical Sui addresses. Without them, tracked-wallet approval is blocked. |
| BLAST_TELEGRAM_BOT_TOKEN | Telegram process only | Matching token, stored as a secret |
| BLAST_TELEGRAM_WALLET_REFRESH | API and Telegram process | Optional. Enable on both only after migration 0196, with the separate AI wallet enabled. Defaults off. |

### Returning to a paper quote

The chat link lasts until disconnect. Verification of a separate AI wallet lasts five minutes. With refresh enabled, selecting slippage for a new paper quote can ask the API to recheck a previously verified address. The API only reads Privy and only accepts the same owner, grant and separate wallet. The poller has no Privy credentials. A missing wallet still requires explicit setup on Blast.

The API checks for work once per second after each pass. Each replica handles at most eight requests per pass, further limited by Privy concurrency. A request expires after ten seconds. The bot waits up to four seconds between reads, then falls back to a view-only quote. Failed requests can be retried after 30 seconds. A new web check or disconnect supersedes pending work. Review and confirmation never refresh an expired verification. Ask for a new quote instead.

Monitor `telegram_wallet_refresh_failed` for check errors and `telegram_wallet_refresh_unavailable` for queue errors. Disable the flag on both processes before reverting 0196. This feature does not create wallets, enable deposits, delegate signing or run a model.

Apply migrations through `0199_social_telegram_paper_wallet` to the shared staging database before starting the bot. Each paper quote pins one wallet verification. A fresh check, even for the same address, invalidates the old buttons. Ask for a new quote. Existing history remains readable. Before rolling back 0199, stop the bot and let all pending paper quotes expire (up to 60 seconds).

Configure the existing Sui reader. The process entry point from the root is `node --import ./scripts/register-runtime-types.mjs scripts/telegram-bot.ts`. Run only one poller on a dedicated bot with no webhook. Keep wallet secrets out of the worker. Each client takes the URL, its own Access pair and its own signing key. Leaving all four settings absent disables the agent. Partial configuration or supplying the other process’s key fails startup. The Worker refuses traffic if either signing key is missing or both are equal. Readiness checks authenticated dispatch, a SQLite query and provider key presence. It cannot verify the OpenRouter account or model availability.

Protocol v2 authenticates the scope and request body together, including a timestamp, event digest and opaque actor per link grant. Both clients hash the same random grant UUID with a fixed domain tag. Rotating a signing key preserves the actor. A new link gets a fresh UUID. The Worker checks the scope and command before contacting the Durable Object. The 30-second admission window requires synchronized clocks. The agent keeps a five-minute coin reference. Use /forget to clear it and /disconnect to revoke the link.

Upgrade the Worker, API and poller together before admitting users. The Worker rejects v1 traffic. Its old test actors belong to a different namespace. Clear any pilot v1 links and state before cutover. Verify that disconnecting in the staging API revokes the poller’s actor and leaves a new link unaffected.

Disconnect removes database access immediately. The same transaction queues the old grant for context cleanup, including on account deletion. A positive Worker acknowledgement clears the queue entry. A configured poller retries up to four overdue revocations per maintenance pass, capped by `BLAST_TELEGRAM_CONCURRENCY`. Repeated revocations never run a model. Monitor `telegram_agent_cleanup_pending`, `telegram_agent_cleanup_claim_failed` and the overdue count in `social_telegram_revocations`. Drain the queue before retiring a bot or changing its Worker namespace.

### Private loopback smoke test

Before staging is available, run `node test/local-smoke.mjs access` from agents/telegram. Miniflare starts on an ephemeral 127.0.0.1 port with simulated Access and random local credentials. The probe checks the Worker without calling OpenRouter and deletes its local state on exit. This does not test hosted Access policy or Telegram.

To test a real provider, inject a dedicated nonrenewing capped `OPENROUTER_API_KEY` securely into the runner and set `BLAST_AGENT_LOCAL_PROBE_ALLOW_PAID=yes`. Run `node test/local-smoke.mjs haiku` or `node test/local-smoke.mjs deepseek` once. The runner [checks the key limit](https://openrouter.ai/docs/api/reference/limits) before allowing at most one plan and one streaming answer. It requires at least $0.002 remaining. The parent process retains the key and injects it only on approved requests to OpenRouter. Use a clean environment without user or production secrets. The fixture uses synthetic messages outside the account ledger. Reconcile uncertain outcomes before repeating.

Both [Haiku](https://openrouter.ai/api/v1/models/anthropic/claude-haiku-5.5/endpoints) and [DeepSeek](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1017/endpoints) need routes at or below $0.10 per million input tokens and $0.50 per million output tokens, with zero per-request fees. Check strict structured output, token limits, [reasoning off](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) and DeepSeek temperature support against the [public model catalog](https://openrouter.ai/api/v1/models). Account-level privacy and routing restrictions can narrow available providers further.

### Restricted staging smoke test

Run from agents/telegram with the four client settings injected securely into the process. Use a short-lived smoke service token and the staging poller HMAC. Keep the API revocation secret out of the smoke runner. Give no production, Telegram, OpenRouter or Cloudflare management credentials to the runner. Replace the sample hostname with the exact configured staging hostname.

```sh
node test/hosted-smoke.mjs staging-agent.example.org access
```

This checks readiness, missing Access credentials, an invalid signature, receipt replay, separation of two synthetic grants and revocation without inference. It creates two revoked staging actors. If it passes and the provider key has a hard nonrenewing spending cap, run the following separately to exercise each model. Each run attempts one structured plan and one streaming answer. These use provider funds directly outside the Telegram account ledger. No user data or real trades are involved.

```sh
node test/hosted-smoke.mjs staging-agent.example.org haiku
node test/hosted-smoke.mjs staging-agent.example.org deepseek
```

Check aggregate usage against the provider account. A failed run can incur cost. Reconcile uncertain calls before any retry. The probe verifies draft frames and final metering. Keep invitations disabled until a separate linked private staging chat verifies those paths, disconnect and cleanup.

## Recover submitted trades

Receipt recovery defaults off. Keep it off for the pilot. It requires migration
`0197_social_telegram_settlement` and a separately approved rollout.
`BLAST_TELEGRAM_SETTLEMENT=true` starts a read-only Sui lookup in the bot process.
`BLAST_TELEGRAM_SETTLEMENT_CONCURRENCY` bounds one page per process (default 4,
maximum 8). The first page runs at startup. The next starts five seconds after
the previous page finishes. Each page shares one market read per launch and
performs at most one transaction lookup per saved digest after checking chain identity.

Recovery never signs, resubmits or creates orders. It
can finish a submitted digest after unlink without restoring access. Uncertain
results keep the wallet locked. A verified on-chain failure records its checkpoint.
A verified fill also records the event index and net output separately from the quote.
Concurrent workers can read the same page. Only the matching submitted snapshot
can transition once.

Inspect `telegram.trade.settlement` for confirmed, failed, pending, unchanged
and error counts on nonempty pages. A page read failure logs
`telegram_settlement_read_failed`. To stop recovery, disable the flag and drain
the worker. Preserve the additive columns once any chain outcome is recorded.

### Private trade receipts

`BLAST_TELEGRAM_RECEIPTS` defaults off. Keep it off for the pilot. With migration
`0198_social_telegram_receipts`, setting it to `true` enables private
`/receipts` for the five most recent verified trades by order creation time.
Reading them requires the original active Telegram link, current primary
membership and the same wallet activation. Trial expiry does not hide a
settled trade. Paper quotes and local signing failures never appear here.

When both recovery and receipts are enabled, a newly verified outcome queues
one notification in the same database update. After each recovery page, even
an empty page, the worker claims up to the configured page size and rechecks
recipient access before sending. Notifications older than five minutes are
discarded. Enabling receipts never queues old fills.

Claiming consumes the notification before any network call. An interruption
after claim or an ambiguous Telegram response can lose the push. Use
`/receipts` to read the result. Inspect `telegram.trade.receipts` for accepted,
skipped, unknown and error counts. Acceptance reports a successful transport
call only. A page failure logs `telegram_receipt_claim_failed`. Disable both
flags to stop the worker and keep the schema if there are outstanding claims.
The down migration refuses to discard pending notifications.

## Friends pilot

The invite list only controls free inference. Use the numeric ID shown in the linked private chat under `/status`. Never use handles, link codes or group IDs. Restart the single poller after changing the list. Removing an ID stops new free requests. Re-adding it restores the original trial clock and spend. Paid accounts use their own funds.

Each friend has one trial across reconnects and bots. A unique account and a unique Telegram ID prevent repeat claims. Stop after 72 hours, 100,000 combined tokens or $10 per person including the [Standard funding fee](https://openrouter.ai/pricing/), whichever comes first. This is a maximum, not transferable credit. An invite list of N people can cost up to N times $10 in model funding. Hosting and taxes are outside that calculation.

The account lock serializes reservations and settlement. Count $0.001 for every unconfirmed trial request and the provider cost once settled. Test affordability using exact PostgreSQL numeric arithmetic before dispatch. The cost multiplier assumes Standard at 5.5%. Revalidate it before changing plan. Recheck the request size, output limit and route price ceiling together before enabling other models. Use a dedicated key with a nonrenewing limit for the pilot and disable automatic funding.

## Credit operations

The trial is opt-in for up to 72 hours and 100,000 combined tokens on Haiku. Paid users can choose Haiku or DeepSeek under /status. Each request reserves 4,096 trial tokens or $0.001 prepaid credit. Settle once using reported usage and cost. Release a confirmed nonbillable request. Keep unknown outcomes pending for reconciliation and never retry an uncertain generation automatically.

Only a separate payment processor with the blast_telegram_payment role may record verified funds. Neither the bot nor the web role should receive that role. The following parameterized statements describe the processor contract. Checkout and reconciliation automation remain outside this pilot.

```sql
INSERT INTO social_telegram_ai_credits (payment_id, account_id, amount_usd, buffer_bps)
VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING;
```

Verify the processor receipt, account, currency and amount before crediting. On replay, compare the existing row to all four parameters and reject any mismatch. The default 1,000 basis points holds $2 of a $20 credit. After reconciling outstanding usage, release the reserve once to the account balance.

```sql
INSERT INTO social_telegram_ai_releases (payment_id)
VALUES ($1) ON CONFLICT DO NOTHING;
```

An in-bot Stars payment must be verified before translating net proceeds into USD credits. No live conversion rate or checkout is configured.

## General scanner

One optional second Telegram identity shares the private poller process. Configure it on exactly one running entry point (telegram-owner or telegram-bot). Provide a separate BLAST_SCANNER_BOT_TOKEN, BLAST_SCANNER_BOT_USERNAME without @, comma-separated negative BLAST_SCANNER_CHAT_IDS, the public trading flag and DATABASE_REPLICA_URL with the dedicated reader login. Set group privacy off before adding the bot as an ordinary member. Omit the scanner token to disable it.

Only General in listed groups accepts a leading @BlastFunScannerBot followed by a coin link or full Sui coin type. Add vesting before the link for unlocks. Reply to a coin post with the tag alone or with vesting. Tagged /coin, /vesting and /help also work. Untagged messages and other topics stay silent. There is no group wallet, account lookup, transaction execution or model call.

The scanner caches public reads for ten seconds. It allows one request per second and one reply per three seconds per chat, with fifteen seconds between identical cards. BLAST_SCANNER_CONCURRENCY defaults to two and caps at four. Roll out with a read-only check on a known public coin and confirm telegram_scanner_polling after restart. Never start a second consumer for either token.
