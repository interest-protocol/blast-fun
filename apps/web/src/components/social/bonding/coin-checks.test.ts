import assert from "node:assert/strict";
import test from "node:test";

import { checkStatsOf, frameHealth, largestStat } from "./coin-checks.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { fixtureMarket } from "../../../../test/fixtures/presale-pages/market-fixtures.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

const stats = (health: Partial<LiveCoinStats["health"]> | null): LiveCoinStats =>
  ({ health: health === null ? null : { top10Bps: null, devBps: null, devSold: null, sniperBps: null, insiderBps: null, bundledBps: null, top25Bps: null, curveBps: null, ...health } } as LiveCoinStats);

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
  assert.equal(stats.largest?.text, "14%");
  assert.equal(stats.largest?.say, "The largest holder owns 14%");
  assert.equal(stats.dev?.none, true);
  assert.equal(stats.dev?.note, "No dev wallet");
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

test("pool liquidity is drawn only when the read has a number for it", () => {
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
  assert.equal(skipped.text, "9%");
  assert.equal(skipped.excludesServices, true);
  assert.equal(skipped.say, "The largest holder outside service wallets owns 9%");
  const only = largestStat({ holders: [burn], share_bps: 4_000 }, true);
  assert.equal(only.none, true);
  assert.equal(only.say, "Only service wallets among the largest holders");
  // Tags alone (no `top10_excludes_services`): Top 10 still counts services, so Largest does too.
  const tagged = largestStat({ holders: [burn, trader], share_bps: 4_900 });
  assert.equal(tagged.text, "40%");
  assert.equal(tagged.excludesServices, undefined);
  assert.equal(tagged.say, "The largest holder owns 40%");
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
