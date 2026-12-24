import assert from "node:assert/strict";
import test from "node:test";

import { checkStatsOf, devSoldPercent, fewHoldersStat, frameHealth, holderReadOf, inFirstDay, largestStat, newestHolders, noTradesStat } from "./coin-checks.ts";
import { coinChecks, levelReason } from "./coin-risk.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

const stats = (health: Partial<LiveCoinStats["health"]> | null): LiveCoinStats =>
  ({ windows: { "24h": { trades: null } }, health: health === null ? null : { top10Bps: null, devBps: null, devSold: null, sniperBps: null, insiderBps: null, bundledBps: null, top25Bps: null, curveBps: null, devBoughtBps: null, devSoldBps: null, ...health } } as LiveCoinStats);

test("no frame and an empty health block both lay nothing over the read", () => {
  assert.deepEqual(frameHealth(null), {});
  assert.deepEqual(frameHealth(stats(null)), {});
});

// The whole point of the merge: a relay that sends no sniper figure must not turn the read's own
// shares into nothing. `null` is "not answered", never "zero".
test("a null share is left out, so it cannot overwrite a figure the read answered", () => {
  assert.deepEqual(frameHealth(stats({ top10Bps: null, sniperBps: null })), {});
  assert.deepEqual(frameHealth(stats({ top10Bps: 1_200, sniperBps: null })), { top10Bps: 1_200 });
});

// Zero is a figure. A coin whose snipers hold nothing is a fact worth drawing, and it must survive
// a merge written with `&&` on a number.
test("Top 25 comes from the frame, else the read, and never reads below its own Top 10", () => {
  const coin = saleCoin({ trader_stats: { top10_bps: 3_893, top25_bps: 5_210, dev: null, net_usd: null, net_as_of_ms: null } });
  const top25 = (streamed: LiveCoinStats | null, from = coin) => checkStatsOf({ coin: from, streamed, latest: null, liquidityUsd: null }).top25;
  assert.equal(top25(null)?.text, "52%");
  assert.equal(top25(stats({ top10Bps: 3_900, top25Bps: 5_400 }))?.text, "54%");
  assert.equal(top25(stats({ top10Bps: 5_500 }))?.none, true, "a newer Top 10 above the read's Top 25 is two moments");
  assert.equal(top25(null, saleCoin()), undefined, "a server that does not send it draws no line");
  assert.equal(top25(null, { ...coin, trader_stats: { ...coin.trader_stats!, top25_bps: null } })?.none, true, "a read without a figure keeps the line");
  assert.equal(top25(null, { ...coin, trader_stats: { ...coin.trader_stats!, top10_excludes_services: true } })?.say, "Top 25 holders own 52%, service wallets left out");
});

test("a share of zero is a share, and is carried", () => {
  assert.deepEqual(frameHealth(stats({ sniperBps: 0 })), { sniperBps: 0 });
});

test("every share the panel reads is carried, and curveBps is not among them", () => {
  const carried = frameHealth(stats({ top10Bps: 1_200, sniperBps: 250, insiderBps: 80, bundledBps: 40, curveBps: 9_000 }));
  assert.deepEqual(carried, { top10Bps: 1_200, sniperBps: 250, insiderBps: 80, bundledBps: 40 });
});

test("measured live shares and a creator sale supersede conflicting read flags", () => {
  const read = { noDev: true, top10Missing: true, sniperBps: 0 } as const;
  assert.deepEqual(frameHealth(stats({ devSold: true, devBps: 0, top10Bps: 4_500 }), read),
    { devSold: true, devBps: 0, top10Bps: 4_500, sniperBps: 0 });
  assert.deepEqual(frameHealth(stats({}), { devSold: true, devBps: 300 }), { devSold: true, devBps: 300 }, "a frame without a Dev keeps the read's on screen");
  assert.deepEqual(frameHealth(stats({ devBps: 310 }), { devSold: true, devBps: 300 }), { devSold: true, devBps: 310 }, "a moved fee cap's frame has the share, the read has the sale");
  assert.deepEqual(frameHealth(stats({ devSold: false }), { devSold: true }), { devSold: false });
});

// The Checks card's figures (`checkStatsOf`), from Home's row as a graduated sale's page reads it.
const saleCoin = (patch: Partial<HomeCoin> = {}): HomeCoin => ({
  ...fixtureMarket(10),
  trader_stats: { top10_bps: 3_893, dev: null, net_usd: null, net_as_of_ms: null },
  ...patch,
});

test("a graduated sale's row draws Top 10, the largest holder, and no dev wallet as a fact, not a risk", () => {
  const coin = saleCoin();
  const top = coin.top_holders.holders[0]!;
  const stats = checkStatsOf({ coin: { ...coin, top_holders: { ...coin.top_holders, holders: [{ ...top, share_bps: 1_488 }, ...coin.top_holders.holders.slice(1)] } }, streamed: null, latest: null, liquidityUsd: null });
  assert.equal(stats.top10?.text, "38%");
  assert.equal(stats.largest?.text, "14.8%");
  assert.equal(stats.largest?.say, "The largest holder owns 14.8%");
  // No launcher, no Dev row: never "No dev wallet".
  assert.equal(stats.dev, undefined);
});

// "No holder data" is a missing figure. The holder health read answers 0 for a Blast coin no wallet
// holds, and drawn as 0% that is the cleanest Top 10 a coin can have: a claim nobody measured.
test("a row with no holders shows Top 10 and the largest holder as unavailable, never 0%", () => {
  const stats = checkStatsOf({ coin: saleCoin({ top_holders: { holders: [], share_bps: null }, trader_stats: { top10_bps: 0, dev: null, net_usd: null, net_as_of_ms: null } }), streamed: null, latest: null, liquidityUsd: null });
  assert.equal(stats.top10?.none, true);
  assert.equal(stats.top10?.say, "No Top 10 share for this coin yet");
  assert.equal(stats.largest?.none, true);
  assert.equal(stats.largest?.say, "No holder data for this coin yet");
});

test("a frame that measured a share keeps it even when the row's holder list is empty", () => {
  const drawn = checkStatsOf({ coin: saleCoin({ top_holders: { holders: [], share_bps: null } }), streamed: stats({ top10Bps: 2_100 }), latest: null, liquidityUsd: null });
  assert.equal(drawn.top10?.text, "21%");
});

// No read answers snipers, so when a read catches up with the frame nothing could replace them: the
// row went, and a High it had set went with it.
test("a read that catches up with the frame takes its own shares back, and leaves the frame-only ones", () => {
  const coin = saleCoin();
  const latest = stats({ top10Bps: 2_100, sniperBps: 900, insiderBps: 0, bundledBps: 40 });
  const caughtUp = checkStatsOf({ coin, streamed: null, latest, liquidityUsd: null });
  assert.equal(caughtUp.top10?.text, "38%", "the read has its own Top 10, so the withheld frame's is not drawn");
  assert.equal(caughtUp.snipers?.text, "9%");
  assert.equal(caughtUp.insiders?.text, "0%", "a measured zero stays a figure");
  assert.equal(caughtUp.bundled?.text, "0.4%");
  const unmeasured = checkStatsOf({ coin, streamed: null, latest: stats({ top10Bps: 2_100 }), liquidityUsd: null });
  assert.equal(unmeasured.snipers, undefined, "a frame that measured no snipers draws no row");
});

test("the largest holder's share floors like every share, and its zero is a reading", () => {
  const holder = fixtureMarket(1).top_holders.holders[0]!;
  assert.equal(largestStat({ holders: [{ ...holder, share_bps: 0 }], share_bps: 0 }).zero, true);
  assert.equal(largestStat({ holders: [{ ...holder, share_bps: 9 }], share_bps: 9 }).text, "<0.1%");
  assert.equal(largestStat({ holders: [{ ...holder, share_bps: null }], share_bps: null }).none, true);
});

test("almost no holders is a warning, and an unknown count is not", () => {
  assert.deepEqual([0, 1, 9].map((count) => fewHoldersStat(count)?.text), ["None", "Only 1", "Only 9"]);
  assert.equal(fewHoldersStat(1)?.say, "Only 1 wallet holds this coin");
  assert.deepEqual([10, null, undefined].map((count) => fewHoldersStat(count)), [undefined, undefined, undefined]);
  const live = { ...stats({}), holderRead: { holders: 25, atMs: saleCoin().holders_as_of_ms! + 1 } } as LiveCoinStats;
  assert.equal(checkStatsOf({ coin: saleCoin({ holders: 3 }), streamed: null, latest: null, liquidityUsd: null }).holders?.text, "Only 3");
  assert.equal(checkStatsOf({ coin: saleCoin({ holders: 3 }), streamed: live, latest: live, liquidityUsd: null }).holders, undefined, "the live count is newer");
  assert.equal(checkStatsOf({ coin: saleCoin({ holders: 1 }), holders: 40, streamed: null, latest: null, liquidityUsd: null }).holders, undefined, "the page's own count is the one it warns about");
});

test("few holders carry no band until the coin is a day old, and an unknown age is not new", () => {
  const { activity } = saleCoin();
  const day = 86_400_000;
  const aged = (launched_ms: number | null, opened_ms: number | null = null) => ({ launched_ms, opened_ms, activity });
  assert.equal(inFirstDay([aged(activity.to_ms - day + 1)]), true);
  assert.equal(inFirstDay([aged(activity.to_ms - day)]), false);
  assert.equal(inFirstDay([aged(null, activity.to_ms)]), true);
  assert.equal(inFirstDay([aged(null)]), false);
  assert.equal(inFirstDay([aged(activity.to_ms - 60_000), aged(null)]), true, "one read knows the date");
  assert.equal(inFirstDay([aged(activity.to_ms - 60_000), aged(activity.to_ms - 2 * day)]), false, "the older date stands");
  assert.equal(inFirstDay([aged(activity.to_ms - day + 1_000)], activity.to_ms + 1_000), false, "the live count is from after its first day");
  const holders = (launched_ms: number) => checkStatsOf({ coin: saleCoin({ holders: 3, launched_ms }), streamed: null, latest: null, liquidityUsd: null }).holders;
  assert.deepEqual([holders(activity.to_ms - 60_000)?.unbanded, holders(activity.to_ms - 2 * day)?.unbanded], [true, undefined]);
  assert.deepEqual([holders(activity.to_ms - 60_000)?.text, holders(activity.to_ms - 2 * day)?.text], ["Only 3 · new coin", "Only 3"]);
});

test("no trades is said only when the newest read counted a whole day and found none", () => {
  const base = saleCoin();
  const at = base.activity.to_ms;
  const day = 86_400_000;
  const swaps = (count: number | null, to_ms = at) => ({ scope: "cetus_bluefin" as const, count, market_checkpoint: 1, to_ms });
  const idle = { ...base, last_trade_ms: null, launched_ms: at - 2 * day, activity: { ...base.activity, window: "24h" as const, latest_ms: null, buyers: 0, sellers: 0 } };
  const curve = { ...idle, venue: "blast_curve" };
  const text = (read: Parameters<typeof noTradesStat>[0][number], liveSinceMs?: number) => noTradesStat([read], liveSinceMs)?.text;
  assert.equal(text(curve), "None");
  assert.equal(text({ ...curve, last_trade_ms: at - 60_000 }), undefined, "traded a minute ago");
  assert.equal(text({ ...curve, launched_ms: at - 60_000 }), undefined, "its first day is not over");
  const pool = { ...idle, venue: "bluefin" };
  assert.equal(text({ ...pool, dex_swaps: swaps(0) }), "None");
  for (const dex_swaps of [undefined, swaps(null), swaps(1)]) assert.equal(text({ ...pool, dex_swaps }), undefined);
  assert.equal(text({ ...pool, venue: "momentum", dex_swaps: swaps(0) }), undefined, "its pool's swaps are not counted");
  const hour = { ...pool, activity: { ...pool.activity, window: "1h" as const }, dex_swaps: swaps(0), past_line: { from_ms: at - 3 * day, to_ms: at - 2 * day, closes_bps: [10_000] } };
  assert.equal(text(hour), undefined, "the charted pools' last trade says nothing of any other pool");
  assert.equal(text({ ...curve, launched_ms: null, opened_ms: null, last_trade_ms: at - 2 * day }), undefined, "an unknown age proves nothing");
  // A swap counted two minutes ago may have left the day by the newer read, whichever read comes first.
  const [zero, one] = [{ ...pool, dex_swaps: swaps(0) }, { ...pool, dex_swaps: swaps(1, at - 120_000) }];
  assert.deepEqual([noTradesStat([zero, one])?.text, noTradesStat([one, zero])?.text], ["None", "None"]);
  assert.equal(noTradesStat([{ ...pool, dex_swaps: swaps(0, at - 120_000) }, { ...pool, dex_swaps: swaps(1) }]), undefined);
  assert.deepEqual([text(zero, at - day - 1), text(zero, at - day)], ["None", undefined]);
  // A presale backer's claim moves the read's latest time without a trade.
  const read = (activity: Partial<typeof base.activity>) => checkStatsOf({ coin: { ...idle, venue: "bluefin", dex_swaps: swaps(0), activity: { ...idle.activity, latest_ms: at, ...activity } }, streamed: null, latest: null, liquidityUsd: null }).trades;
  assert.equal(read({ claimers: 1 })?.text, "None");
  assert.equal(read({ claimers: 1, buyers: 1 }), undefined);
  const traded = { ...stats({}), tradedSinceMs: at - 60_000 } as LiveCoinStats;
  assert.equal(checkStatsOf({ coin: curve, streamed: null, latest: null, liquidityUsd: null }).trades?.text, "None");
  assert.equal(checkStatsOf({ coin: curve, streamed: traded, latest: traded, liquidityUsd: null }).trades, undefined, "a live trade clears it before the next read");
  assert.equal(checkStatsOf({ coin: curve, streamed: null, latest: { ...traded, tradedSinceMs: at - 2 * day }, liquidityUsd: null }).trades?.text, "None", "a live trade that has left the day");
});

test("the newest holder count is the one shown and graded", () => {
  const [forty, one] = [{ holders: 40, checkpoint: 100 }, { holders: 1, checkpoint: 101 }];
  assert.deepEqual([newestHolders(forty, one), newestHolders(one, forty)], [1, 1]);
  assert.equal(newestHolders({ holders: null, checkpoint: 102 }, forty), 40, "a frame that could not count hides no count");
  assert.equal(newestHolders({ holders: 7 }, { holders: 8 }), 7);
  assert.equal(newestHolders({ holders: null }), null);
  const indexed = { holders: 3, market_checkpoint: 9, as_of_ms: 5 };
  assert.deepEqual(holderReadOf({ holders: 4, holders_as_of_ms: 1, holder_observation: indexed }), { holders: 3, checkpoint: 9, atMs: 5 });
});

test("pool liquidity is drawn only when the read has a number for it", () => {
  assert.equal(checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd: "0" }).liq?.text, "$0", "a drained pool is a figure");
  const pool = (liquidityUsd: string) => checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd }).liq?.text;
  assert.deepEqual(["3496", "4999", "5000"].map(pool), ["$3.5K", "$4,999", "$5K"], "a warning never reads as the figure that clears it");
  assert.equal(checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd: "11000.00" }).liq?.text, "$11K");
  assert.equal(checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd: null }).liq, undefined);
});

// A burn address or Blast's own wallet holds the coin but is no trader's position: Largest skips it,
// as the Top 10 figure does, so a burn wallet never reads as the coin's largest holder.
test("the largest holder skips service wallets only under Top 10's rule, and says so", () => {
  const holder = fixtureMarket(1).top_holders.holders[0]!;
  const burn = { ...holder, share_bps: 4_000, service: { kind: "service", name: "Burn address" } };
  const trader = { ...holder, actor: { type: "address" as const, address: `0x${"b".repeat(64)}`, short: "0xbbbb…bbbb" }, share_bps: 900 };
  const skipped = largestStat({ holders: [burn, trader], share_bps: 4_900 }, true);
  assert.equal(skipped.text, "9.0%");
  assert.equal(skipped.excludesServices, true);
  assert.equal(skipped.say, "The largest holder outside service wallets owns 9.0%");
  const only = largestStat({ holders: [burn], share_bps: 4_000 }, true);
  assert.equal(only.none, true);
  assert.equal(only.say, "Only service wallets among the largest holders");
  // Tags alone (no `top10_excludes_services`): Top 10 still counts services, so Largest does too.
  const tagged = largestStat({ holders: [burn, trader], share_bps: 4_900 });
  assert.equal(tagged.text, "40.0%");
  assert.equal(tagged.excludesServices, undefined);
  assert.equal(tagged.say, "The largest holder owns 40.0%");
});

test("the Checks card's Top 10 states the rule when the read leaves service wallets out, also under a live frame", () => {
  const ruled = saleCoin({ trader_stats: { top10_bps: 3_893, dev: null, net_usd: null, net_as_of_ms: null, top10_excludes_services: true } });
  assert.equal(checkStatsOf({ coin: ruled, streamed: null, latest: null, liquidityUsd: null }).top10?.excludesServices, true);
  assert.equal(checkStatsOf({ coin: ruled, streamed: null, latest: null, liquidityUsd: null }).largest?.excludesServices, true, "Largest follows the same rule");
  assert.equal(checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd: null }).largest?.excludesServices, undefined);
  const live = checkStatsOf({ coin: ruled, streamed: stats({ top10Bps: 2_100 }), latest: null, liquidityUsd: null }).top10;
  assert.equal(live?.text, "21%");
  assert.equal(live?.excludesServices, true);
  assert.equal(checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd: null }).top10?.excludesServices, undefined);
});

// Jose, 2026-12-19: Largest holder leaves the dev out; the dev has its own row.
test("the largest holder leaves out the dev, by wallet or by the dev's account", () => {
  const coin = saleCoin();
  const [first, second] = coin.top_holders.holders;
  const byWallet = { address: first!.actor.type === "address" ? first!.actor.address : `0x${"d".repeat(64)}`, callsign: null };
  const holders = { ...coin.top_holders, holders: [{ ...first!, actor: { type: "address" as const, address: byWallet.address, short: "0xdddd…dddd" }, share_bps: 3_480 }, { ...second!, share_bps: 1_100 }] };
  assert.equal(largestStat(holders).text, "34.8%");
  const left = largestStat(holders, false, byWallet);
  assert.equal(left.text, "11.0%");
  assert.equal(left.say, "The largest holder other than the dev owns 11.0%");
  const account = { type: "account" as const, callsign: "devname", display_name: null, avatar_url: null, x_handle: null, path: "/@devname", verified: false };
  const viaAccount = { ...holders, holders: [{ ...holders.holders[0]!, actor: account }, holders.holders[1]!] };
  assert.equal(largestStat(viaAccount, false, { address: byWallet.address, callsign: "devname" }).text, "11.0%");
  assert.equal(largestStat(viaAccount, false, { address: byWallet.address, callsign: null }).text, "34.8%", "an account whose callsign is not known yet still counts");
});

// BCAT, 2026-12-19: a row without trader stats drew Low on Largest alone. While the page re-reads
// it, the card holds its level; once the re-reads are spent it stands on the checks it has.
test("a row without trader stats holds the level only while the page re-reads it", () => {
  const coin: HomeCoin = { ...saleCoin(), trader_stats: undefined };
  assert.equal(checkStatsOf({ coin, streamed: null, latest: null, liquidityUsd: null, statsRetry: true }).unread, true);
  assert.equal(checkStatsOf({ coin, streamed: null, latest: null, liquidityUsd: null, statsRetry: false }).unread, undefined);
  assert.equal(checkStatsOf({ coin: saleCoin(), streamed: null, latest: null, liquidityUsd: null, statsRetry: true }).unread, undefined, "a row with its stats is read");
  const framed = checkStatsOf({ coin, streamed: stats({ top10Bps: 1_200, devBps: 40, devSold: false }), latest: null, liquidityUsd: null, statsRetry: true });
  assert.equal(framed.unread, undefined, "a live frame that answered Top 10 and Dev fills the gap");
});

test("a coin read re-reads fast only while it lacks trader stats, for the page's first minute", async () => {
  const { statsRetrying, traderStatsPoll, STATS_RETRY_MS } = await import("#web/components/presale-pages/sale-market-poll.ts");
  const opened = 1_000_000;
  type Answer = { coins: { tradable: boolean; trader_stats?: unknown }[] };
  const bare: Answer = { coins: [{ tradable: true }] };
  const read: Answer = { coins: [{ tradable: true, trader_stats: {} }] };
  const bonding: Answer = { coins: [{ tradable: false }] };
  assert.equal(statsRetrying(bare, opened + 1_000, opened), true);
  assert.equal(statsRetrying(bare, opened - 5_000, opened), true, "a cached answer from before the page opened counts as this page's first");
  assert.equal(statsRetrying(bare, opened + STATS_RETRY_MS, opened), false, "after a minute the card stands on what it has");
  assert.equal(statsRetrying(read, opened + 1_000, opened), false);
  // dev.blast.fun, 2026-12-19: HEAR and MRKT drew "Low risk" on Largest alone. `tradable` is false
  // on every bonding coin, so a test on it skipped the re-read for exactly the coins that need it.
  assert.equal(statsRetrying(bonding, opened + 1_000, opened), true, "a bonding coin waits too");
  const query = (data: Answer, at: number) => ({ state: { status: "success", data, dataUpdatedAt: at, errorUpdatedAt: 0, dataUpdateCount: 5, errorUpdateCount: 0 } });
  const within = (ms: number, base: number) => ms >= base && ms <= base * 1.2;
  assert.ok(within(traderStatsPoll(true, opened)(query(bare, opened + 1_000)), 6_000));
  assert.ok(within(traderStatsPoll(true, opened)(query(bare, opened + STATS_RETRY_MS)), 60_000));
  assert.ok(within(traderStatsPoll(true, opened)(query(read, opened + 1_000)), 60_000));
});

test("a holder just past 10% shows two decimals, so a High never reads 10.0%", () => {
  const holder = fixtureMarket(1).top_holders.holders[0]!;
  assert.equal(largestStat({ holders: [{ ...holder, share_bps: 1_000 }], share_bps: 1_000 }).text, "10.0%");
  assert.equal(largestStat({ holders: [{ ...holder, share_bps: 1_003 }], share_bps: 1_003 }).text, "10.03%");
  assert.equal(largestStat({ holders: [{ ...holder, share_bps: 1_010 }], share_bps: 1_010 }).text, "10.1%");
});

test("the level waits while an account leads the holders and the dev's account is not known yet", () => {
  const coin = saleCoin();
  const account = { type: "account" as const, callsign: "someone", display_name: null, avatar_url: null, x_handle: null, path: "/@someone", verified: false };
  const led = { ...coin, top_holders: { ...coin.top_holders, holders: [{ ...coin.top_holders.holders[0]!, actor: account }] } };
  const address = `0x${"d".repeat(64)}`;
  assert.equal(checkStatsOf({ coin: led, streamed: null, latest: null, liquidityUsd: null, dev: { address } }).unread, true);
  assert.equal(checkStatsOf({ coin: led, streamed: null, latest: null, liquidityUsd: null, dev: { address, callsign: null } }).unread, undefined);
  const wallet = { type: "address" as const, address: `0x${"b".repeat(64)}`, short: "0xbbbb…bbbb" };
  const walletLed = { ...coin, top_holders: { ...coin.top_holders, holders: [{ ...coin.top_holders.holders[0]!, actor: wallet }] } };
  assert.equal(checkStatsOf({ coin: walletLed, streamed: null, latest: null, liquidityUsd: null, dev: { address } }).unread, undefined, "a wallet at the top is matched without the profile");
});

test("a dev who sold with no share to place still says so, with no band", () => {
  const coin = saleCoin({ trader_stats: { top10_bps: 1_000, dev: { bps: null, sold: true }, net_usd: null, net_as_of_ms: null } });
  const dev = checkStatsOf({ coin, streamed: null, latest: null, liquidityUsd: null }).dev;
  assert.equal(dev?.text, "Has sold");
  assert.equal(dev?.unbanded, true);
});

test("a failed re-read past the first minute ends the wait too", async () => {
  const { answeredAt, statsRetrying } = await import("#web/components/presale-pages/sale-market-poll.ts");
  const opened = 1_000_000;
  const at = answeredAt({ dataUpdatedAt: opened + 1_000, errorUpdatedAt: opened + 61_000 });
  assert.equal(statsRetrying({ coins: [{}] }, at, opened), false);
});

// Jose, 2026-12-19: "Holds 34.8% · sold 56% of buy", "Holds 0% · sold 100% of buy",
// "Holds 5.1% · hasn't sold". blast-infra#395 sends what the dev bought and sold.
test("the Dev row says how much of its buy the dev sold once the live frame has it", () => {
  const coinOf = (sold: boolean, bps = 3_480) => saleCoin({ trader_stats: { top10_bps: 1_000, dev: { bps, sold }, net_usd: null, net_as_of_ms: null } });
  const devOf = (bought: string | null, sold: string | null, readSold = sold !== "0", frameDevBps: number | null = 3_480, readBps = 3_480) =>
    checkStatsOf({ coin: coinOf(readSold, readBps), streamed: null, latest: stats({ devBps: frameDevBps, devBoughtBps: bought, devSoldBps: sold }), liquidityUsd: null }).dev;
  assert.equal(devOf(null, null, true)?.text, "Holds 34.8% \u00b7 sold", "without the buy, no percent and no band");
  assert.equal(devOf(null, null, true)?.sellPercent, undefined);
  assert.equal(devOf("108", "61")?.text, "Holds 34.8% \u00b7 sold 56% of buy");
  assert.equal(devOf("108", "61")?.sellPercent, 56);
  assert.equal(devOf("108", "61")?.say, "The dev holds 34.8% and has sold 56% of what it bought");
  assert.equal(devOf("108", "108")?.text, "Holds 34.8% \u00b7 sold 100% of buy");
  assert.equal(devOf("108", "0")?.text, "Holds 34.8% \u00b7 hasn\u2019t sold");
  assert.equal(devOf("0", "0")?.text, "Holds 34.8% \u00b7 hasn\u2019t sold", "zero bought bps includes sub-bp buys");
  // Fable review: the totals are floored to whole bps, `dev_sold` is exact and never goes back.
  assert.equal(devOf("1300", "0", true)?.text, "Holds 34.8% \u00b7 sold", "a sale under 1 bps is still a sale");
  assert.equal(devOf("0", "0", true)?.text, "Holds 34.8% \u00b7 sold", "and never \"didn't buy\"");
  assert.equal(devOf("1", "1", true)?.text, "Holds 34.8% \u00b7 sold", "a buy too small to measure has no percent");
  const atHalf = devOf("1000", "500", true, 491, 491)!;
  assert.equal(coinChecks({ dev: atHalf })?.worst, "watch");
  const aboveHalf = devOf("1000", "509", true, 491, 491)!;
  const checks = coinChecks({ dev: aboveHalf });
  assert.equal(checks?.worst, "risk");
  assert.equal(levelReason(checks, "risk"), "dev sold >50% of buy");
  assert.match(aboveHalf.say, /sold more than 50%/);
  // A newer read with another holding means the dev traded since the frame: its totals are dropped.
  const stale = devOf("1300", "130", true, 1_300, 0);
  assert.equal(stale?.text, "Holds 0% \u00b7 sold");
  assert.equal(stale?.sellPercent, undefined);
});

test("a coin whose fee cap moved has a row for the Dev and one for the launcher, each with its own figures", () => {
  const launcher = { bps: 1_300, sold: true, bought_bps: 4_000, sold_bps: 2_700 };
  const of = (patch: Partial<NonNullable<HomeCoin["trader_stats"]>>) =>
    checkStatsOf({ coin: saleCoin({ trader_stats: { top10_bps: 1_000, dev: { bps: 163, sold: false }, net_usd: null, net_as_of_ms: null, ...patch } }), streamed: null, latest: stats({}), liquidityUsd: null });
  const both = of({ launcher });
  assert.deepEqual([both.dev?.text, both.launcher?.text], ["Holds 1.6% \u00b7 hasn\u2019t sold", "Holds 13.0% \u00b7 sold 67% of buy"]);
  assert.equal(both.launcher?.say, "The launcher holds 13.0% and has sold 67% of what it bought");
  assert.equal(of({}).launcher, undefined, "one wallet has one row");
  assert.equal(of({ dev: null, launcher }).dev, undefined);
  assert.equal(of({ dev: null, launcher }).launcher?.value, 1_300, "a cap nobody owns still leaves the launcher");
  // The launcher's last frame before the move, beside a new Dev that happens to hold the same share and sold too.
  const before = stats({ devBps: 163, devSold: true, devBoughtBps: "400", devSoldBps: "300" });
  const moved = checkStatsOf({ coin: saleCoin({ trader_stats: { top10_bps: 1_000, dev: { bps: 163, sold: true }, launcher, net_usd: null, net_as_of_ms: null } }), streamed: null, latest: before, liquidityUsd: null });
  assert.equal(moved.dev?.text, "Holds 1.6% \u00b7 sold", "the launcher's totals are never written as the Dev's");
});

test("the sold percent never rounds to none or all", () => {
  assert.equal(devSoldPercent("10000", "1"), 1);
  assert.equal(devSoldPercent("20000000000000000000", "10000000000000000001"), ">50");
  assert.equal(devSoldPercent("20000000000000000000", "10000000000000000000"), 50);
  assert.equal(devSoldPercent("10000", "9999"), 99);
  assert.equal(devSoldPercent("100", "150"), 100, "more sold than bought (coins it got another way) is all of it");
  assert.equal(devSoldPercent("0", "5"), null);
  assert.equal(devSoldPercent("9".repeat(40), "1"), 1, "totals past 2^53 stay exact");
});

test("a quiet pool's dev totals match the displayed holding and sale flag, yielding to a full frame at the same or a newer checkpoint", () => {
  const coin = saleCoin({ trader_stats: { top10_bps: 1_000, dev: { bps: 400, sold: true }, net_usd: null } });
  const devHealth = { coin: coin.coin_type, asOf: 20, checkpoint: 3, dev_bps: "400", dev_sold: true, dev_bought_bps: "1000", dev_sold_meme_bps: "600" };
  const source = { coin, streamed: null, latest: null, liquidityUsd: null, devHealth };
  assert.equal(checkStatsOf(source).dev?.text, "Holds 4.0% · sold 60% of buy");
  for (const override of [{ dev_bps: "401" }, { dev_sold: false }, { dev_bought_bps: "49" }]) {
    assert.equal(checkStatsOf({ ...source, devHealth: { ...devHealth, ...override } }).dev?.sellPercent, undefined);
  }
  const frame = stats({ devBps: 400, devSold: true, devBoughtBps: "500", devSoldBps: "100" });
  for (const checkpoint of [19, 20, 21]) {
    const latest = { ...frame, checkpoint };
    assert.equal(checkStatsOf({ ...source, latest }).dev?.sellPercent, checkpoint < 20 ? 60 : 20);
  }
  const latest = { ...stats({ devBps: 400 }), checkpoint: 21 };
  assert.equal(checkStatsOf({ ...source, latest }).dev?.sellPercent, undefined, "a newer read with missing totals cannot mix in the old pair");
  const noDev = saleCoin({ trader_stats: { top10_bps: 1_000, dev: null, net_usd: null } });
  assert.equal(checkStatsOf({ ...source, coin: noDev }).dev, undefined);
  const partial = { ...latest, checkpoint: 10 };
  const unknown = saleCoin({ trader_stats: undefined });
  const result = checkStatsOf({ ...source, coin: unknown, streamed: partial, latest: partial,
    devHealth: { ...devHealth, dev_sold_meme_bps: "0" } });
  assert.equal(result.dev?.text, "Holds 4.0%", "a missing sale flag never turns a sub-bp sale into hasn't sold");
});
