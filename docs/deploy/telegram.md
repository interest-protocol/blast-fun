# Blast Live on Telegram

Run one `/app/apps/workers/start.sh telegram` process for up to three mainnet groups.
It reads the committed market projection, checkpoints the queue in PostgreSQL
and sends formatted messages with Blast coin buttons via
[sendAnimation](https://core.telegram.org/bots/api#sendanimation),
[sendMessage](https://core.telegram.org/bots/api#sendmessage) or
[sendPhoto](https://core.telegram.org/bots/api#sendphoto).
It needs no public listener, client polling, signer, group administrator role or Sui node.

The shared Effect runtime manages the process, polling and graceful shutdown.
Each pass uses async TypeScript for PostgreSQL and HTTPS. On shutdown the
current pass can finish before the database pool closes.

## Provision

1. Apply the app migrations through `0188_telegram_community`. The first Telegram migration creates
   three worker tables. If the migration login cannot create roles, have the
   database administrator create `blast_telegram NOLOGIN` first. The schema
   owner must grant `USAGE ON SCHEMA chain_read_v1 TO blast_telegram` if the
   view owner lacks that grant option. As the view owner, apply [the reader grants](../../apps/workers/scripts/telegram-reader.sql).
   Before upgrading an existing sender, reapply those grants for the nine
   migration columns on `chain_read_v1.vaults`. The collector needs those
   columns even when there are no presale trades. The QSUI sender also needs
   `chain_read_v1.listed_coins`: without it every pass fails and no alert is sent.
   Keep the existing cursors.
   Give a dedicated login membership in just that role and ensure it can
   connect to the app database. Verify the login cannot
   read account tables. Use its pooled primary URL as `TELEGRAM_DATABASE_URL`.
2. Prepare a separate Render background worker in Virginia with the repository
   root as context, `apps/workers/Dockerfile`, one 0.5 CPU / 512 MB instance,
   automatic deploys off and the command above. The review-only Blueprint records
   these settings. Do not sync it to provision this worker. Supply `BLAST_NETWORK=mainnet`,
   the matching SDK `BLAST_DEPLOYMENT_FINGERPRINT` and both
   `BLAST_RENDER_POSTGRES_HOST` and `BLAST_RENDER_APP_DATABASE` for Render
   Postgres. Match the database used by the API. Render's default database
   can differ. Use port 5432 and `sslmode=verify-full` as the sole URL option.
   For disposable loopback tests set `BLAST_DEPLOYMENT_TARGET=local` and omit
   the two Render settings. Never import a signing worker's secret group.
3. With `TELEGRAM_MODE` unset or `off` the process exits without connecting.
   Start in `dry-run` with no Telegram secrets. Inspect `telegram.collect` and
   `telegram.delivery` logs for lag and message previews. Check the market
   fingerprint, view grants, statement durations, memory and event counts against
   a representative day. Require quiet-period p95 under 10 seconds before rollout.
4. Register a dedicated bot with [BotFather](https://core.telegram.org/bots/tutorial).
   Keep privacy mode on. Add it as an ordinary member allowed to send messages.
   Check its identity with `getMe`. For a new forum topic, invite the bot first,
   then create the topic from a member account. For a bot without a webhook,
   use the topic creation service message or a command addressed to it and a one-time [getUpdates](https://core.telegram.org/bots/api#getupdates)
   to identify the group and topic. Verify those IDs independently. Keep the token,
   API URLs containing it and inbound updates out of logs.
5. For an approved private smoke test use a separate disposable database and
   test bot. Set worker-only secrets `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
   (negative numeric group ID) and optionally `TELEGRAM_THREAD_ID` (positive).
   Set `TELEGRAM_MODE=live` only for the authorized destination. Check links,
   muted trade alerts and notification settings on mobile. Verify the production
   group separately before enabling it. The live feed pins the deployment,
   bot ID, group and topic on first start. A mismatched binding fails closed.
   Token rotation for the same bot preserves the binding.
6. For a second group, apply `0187_telegram_general`, verify the bot can post
   there and set `TELEGRAM_GENERAL_CHAT_ID` to its distinct numeric supergroup
   ID in live mode. Set `TELEGRAM_GENERAL_THREAD_ID` to an independently verified
   topic ID for this group, or omit it for General. The primary topic never
   carries over. To move an existing feed, pause it, drain in-flight sends,
   verify its old binding and update only that paused row to the new binding.
   Verify the new worker advances its checkpoint before resuming. The worker
   collects new mainnet activity from first startup for this group, with
   independent receipts, pauses and retry limits. It never forwards private
   messages. Removing the variable disables this destination. Re-enabling
   resumes from its saved cursor. Roll back the worker first if needed.
   The down migration refuses to discard existing General feed history.
   For Live Blast only, set `TELEGRAM_PUBLIC_TOPIC_ONLY=true`. The worker then
   uses only this group's verified thread. It retains the existing `general`
   database key and never falls back to General. Other groups keep their history
   without collecting or sending. Check their saved positions before enabling
   them again, as they would resume from those positions.
7. For an additional community group, apply `0188_telegram_community` and
   set `TELEGRAM_COMMUNITY_CHAT_ID` after confirming membership and posting
   permissions. Use a distinct numeric supergroup ID. It has its own cursor
   and posts without a thread ID. Inviting the bot alone never enables a feed.

## Quantum Sui

Use a separate instance of the same worker. Leave Blast Live running with its
current settings. Apply `0203_telegram_qsui` to allow two new feed keys.
The migration leaves existing bindings and receipts intact. Rollback refuses
to discard either QSUI feed.

1. Follow the reader, mainnet, logo and worker setup above. Run with
   `TELEGRAM_MODE=qsui-dry-run` and no bot token. Check only the
   [Quantum Sui launch](https://blast.fun/coin/0x290be2e0c8178381b51027878b3afe73aef54820b21d044a574e4d35e79a292d)
   appears. Collection and reservation check both its launch ID and coin type.
   Check the $1 floor, ONE amounts, milestones and post-migration venue buys.
   Keep vesting off unless the restricted reads below have been verified.
2. Register the dedicated Quantum Sui bot. Verify its identity, group, optional
   topic and animation permissions as above. Test privately on a disposable
   database. Store `TELEGRAM_QSUI_BOT_TOKEN`, `TELEGRAM_QSUI_CHAT_ID` (numeric
   supergroup) and optional `TELEGRAM_QSUI_THREAD_ID` on this worker only.
   Omit the ordinary Blast group and bot settings. QSUI modes ignore them.
   To use the project's original buy clip, forward it privately to this bot
   and set `TELEGRAM_QSUI_BUY_VIDEO_ID` to its Telegram video file ID.
   Verify the source and preview it privately with this bot before activation.
   Only single buys use the video. Milestones and graduation keep Blast
   animations. Without this setting, buys also use Blast animations.
   The [Quantum Sui emoji pack](https://t.me/addemoji/QuantumSui_by_QSUIBlastBot)
   adds one spinning coin per whole USD with a minimum of three and a cap of
   40 below $100. Buys from $100 show 50 coins and whales from $5,000 show 60.
   Recaps use the largest single buy. Verify custom emoji entities in a
   private caption after an ownership change. The fallback is a blue circle.
3. For the approved group set `TELEGRAM_MODE=qsui-live`. Verify the first
   delivery, coin link and queue checkpoint. Live starts at the current
   watermark independently of preview. Use feed `qsui-live` to pause it or
   stop just this worker. Never rewind or replay the original QSUI lock.

## Animation and logo settings

For single alerts, allow the bot to post animations. The worker combines
one of [nine active silent clips](../../packages/server/assets/telegram/) with an
event panel rendered locally in Inter. The coin, event and available USD
amount, market cap or actual curve percentage stay visible throughout the
4.5-second loop. An invalid ticker falls back to the launch ID prefix.
A trade at or above $5,000 on the buy side gets the whale scene. Roughly 1 in
20 standalone whale buys and 1 in 20 graduations receive the golden whale
or Victory Dance respectively. The launch and event position determine the
variant. Launch and milestone headlines take precedence over a folded buy.

The worker image includes a pinned FFmpeg binary. The encoder has a five-second
deadline, one encoding thread, a 3 MiB output limit and no inherited credentials.
Dry run skips the encoder and outbound requests. Set `TELEGRAM_ANIMATIONS=off`
for text with optional static cards. Batches and standalone opening
fills stay text-only. A delayed single buy keeps the full card and original UTC time.

Set `TELEGRAM_LOGO_HOST` to the exact public hostname of the Blast launch
blob store, without a scheme or path, to include eligible logos. Only
hashed 512 × 512 WebP assets in the `create-logos` blob folder on that host
qualify. Each download allows 2 MiB and two seconds with no redirects.
Missing logos leave the ticker visible. With animations off or the encoder
unavailable, launches, milestones and graduations can use a static PNG when
the logo is available. Allow photos in that case. Rendering failures and
confirmed media refusals fall back to formatted text and buttons.
A lost response never triggers a second send.

## Post rules

Dry run and live have independent cursors. Both start at the current market
watermark and never post pre-start history. Every two seconds, read up to
128 complete checkpoints per transaction and catch up before sending.
The inputs join by native position. Launch events supply curve progress and
lifecycle. A presale vault on the same market projection confirms graduation.
Its creation posts once, and later trades must match its sale ID and coin type,
even on another venue. Presale alerts link to the sale page. Commitments,
claims, test SUI presales and trades before migration are excluded. Activity
supplies trader-side amounts for both products. Only purchases and opening fills appear in trade alerts and recaps.
Sales still update curve progress and count toward total market volume.
They cannot trigger milestone alerts. The worker marks pending sell posts
from prior deployments as superseded before claiming a batch.
Ambiguous pool mappings are skipped. The first purchase in a launch
transaction joins its announcement. Opening fills are identified separately.
The settlement pot can move progress but is never a trader. All groups require a confirmed value of at least $1 USD per purchase or
opening fill. Unpriced and smaller trades can move the curve, but appear in
neither alerts nor recaps. The threshold is evaluated before rounding and
checked again when claiming queued posts.

Single alerts link to the coin on Blast and, when available, the transaction
and trader on SuiVision. The copyable coin type must be canonical. Trade
details include amounts, the average execution price, indexed post-trade
market cap, venue and pair when known. One bounded read for a single
trade covers the preceding 24 hours through that event. Above 10,000 indexed
trades the summary is omitted. Volume includes dust and fills and is omitted
if any USD value is missing. Buy counts and repeat buys use the same $1 minimum and exclude
opening fills. A repeat requires another transaction from that wallet.

Buy alerts use the indexed USD value of a single purchase, including a first
buy or a buy that crosses a milestone. At $100, $500, $1,000 and $5,000 the
message shows 4, 8, 16 and 24 emojis respectively, at most eight per row.
A recap can highlight one qualifying buy per featured coin. Cumulative volume,
opening fills and trades with unknown prices never trigger a burst.
The extra emojis use the same message and notification settings.

The SDK calculates progress from the post-trade reserve and target. An
existing launch's first observation seeds its earlier peak from indexed buys.
Only the highest newly crossed level posts at 60%, 90% or target reached.
Migration alone means graduated. Superseded alerts keep the trade when applicable.

Lifecycle posts take priority over milestones, then trades. Bursts use
30-second trade recaps. Totals require the same quote type and decimals.
The oldest unsent trade anchors a window. Older backlog can be combined in
dated recaps. A group has a five-second minimum gap, below Telegram's
[group limit](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this).
The collector uses one database connection. No browser or public API traffic is added.

## Pause and recover

Stop the service to stop all work. To pause delivery while collecting, set
`paused=true` on the selected feed (`live` for the primary group, `general` for the second or `community` for the third). One already claimed send can still finish.

```sql
UPDATE telegram_feeds SET paused=true WHERE feed='live';
SELECT feed,paused,checkpoint,next_send_ms FROM telegram_feeds;
SELECT status,count(*),min(event_ms) FROM telegram_posts WHERE feed='live' GROUP BY status;
```

Investigate sustained `telegram.pass_failed`, lag, paused feeds, rejected or
uncertain messages. Check deployment identity, coverage, cursor regression,
permissions and database connectivity. Fix bot access or the topic before
setting `paused=false`. A confirmed Telegram rate limit delays the whole group
by at least `retry_after`. Explicit server failures retry with bounded backoff.
A lost acknowledgment or an abandoned claim after 30 seconds goes to
`uncertain`. Compare it with group history before any manual reconciliation.
Telegram provides no client idempotency key for this method. Do not blindly
resend, reset a cursor, change the destination binding or drop the tables.
Keep sent and preview receipts for seven days after the 30-second claim window.
Unclaimed superseded rows expire seven days after the event. Unresolved rows
stay available. After a database restore, reconcile the queue before resuming.

## Vesting and buyer names

Apply apps/workers/scripts/telegram-vesting.sql with the indicated owners and
check both restricted reads before enabling TELEGRAM_VESTING=on. The first
pass seeds each feed at the lower committed cut. Subsequent passes collect
funded Blast launch and graduated presale schedules. Do not rewind a feed to
replay an old lock. Each receipt uses vesting:<schedule id> as its source.
The original QSUI creation already has a sent receipt on the general feed.
Turning off the flag leaves queued locks on hold. Each reservation checks
that the schedule is still active and has no refunds or releases. Check
telegram.vesting_unavailable separately from trade delivery.

Single live trade alerts look up the public callsign at the event time
and confirm the wallet's current default SuiNS name in both directions.
No private identity or resolved name is written to a post. The address
remains visible when either lookup fails. Dry runs skip network lookups.
