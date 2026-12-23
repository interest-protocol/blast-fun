import assert from "node:assert/strict";
import test from "node:test";

import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { HOME_BIG_TRADE_USD, HOME_HOLDERS_DEFAULT, socialHomeChartTradesPath, socialHomeHoldersPath, socialHomeMarketPath } from "@blast/core/modules/social/contracts/coin-market.ts";
import { HOME_DEFAULT_QUERY } from "@blast/core/modules/social/contracts/home.ts";
import { parseChartTradesQuery } from "@blast/server/modules/social/home/chart-trades.ts";
import { parseAfterRank, HOLDER_WHYS_PLAIN_SQL, HOLDER_WHYS_SQL, averageBuyUsd, averageEntryUsd, firstBuyMs, payingFills, walletsOfHolders, parseHoldersAverageBuy, parseHoldersBuys, parseCoinInsights, parseHoldersExits, parseHoldersLimit, parseHoldersWhy } from "@blast/server/modules/social/home/holders.ts";
import { decimalDifference, parseMarketCoin, usdOfSides } from "@blast/server/modules/social/home/market.ts";
import { supplyOf } from "@blast/server/modules/social/home/fdv.ts";
import { encodeCursor } from "@blast/server/modules/social/home/codec.ts";
import { decodeHomeCursor, encodeHomeCursor, homeOrder, pageOf, parseHomeQuery, type Rankable } from "@blast/server/modules/social/home/rank.ts";

const COIN = `0x${"ab".repeat(32)}::coin::ORBIT`;
const invalid = (parameter: string) => (error: unknown) => error instanceof SocialRouteError && error.code === "invalid_parameter"
  && (error as SocialRouteError & { extra?: { parameter?: string } }).extra?.parameter === parameter;

test("gap 10: the window's dollar move is exact, signed and trimmed, never a float", () => {
  assert.equal(decimalDifference("0.0413", "0.04"), "0.0013");
  assert.equal(decimalDifference("0.04", "0.0413"), "-0.0013");
  assert.equal(decimalDifference("1", "1.000"), "0");
  assert.equal(decimalDifference("0.000000000000000001", "0"), "0.000000000000000001");
  assert.equal(decimalDifference("12.5", "0.25"), "12.25");
  assert.equal(decimalDifference(null, "1"), null);
  assert.equal(decimalDifference("1", null), null);
  assert.equal(decimalDifference("1e3", "1"), null);
});

test("gap 8: circulating supply is the total less what vesting still holds, never below zero", () => {
  assert.deepEqual(supplyOf("1000", "250"), { total: "1000", escrowed: "250", circulating: "750" });
  assert.deepEqual(supplyOf("1000", null), { total: "1000", escrowed: "0", circulating: "1000" });
  assert.deepEqual(supplyOf("1000", "1500"), { total: "1000", escrowed: "1500", circulating: "0" });
  assert.equal(supplyOf(null, "1"), null);
  assert.equal(supplyOf("-1", "0"), null);
});

test("gap 8: liquidity is both sides at their prices, summed exactly before it rounds, or nothing", () => {
  // 900,000 tokens (9 places) at $0.05 and 45,000 USDC (6 places) at $1.
  assert.equal(usdOfSides([["900000000000000", "0.05", 9], ["45000000000", "1", 6]]), "90000.00");
  // Each side is a third of a cent: rounded alone each is $0.00, summed exactly they are $0.01.
  assert.equal(usdOfSides([["1", "0.003333", 0], ["1", "0.003334", 0]]), "0.01");
  assert.equal(usdOfSides([["5", "0.001", 0]]), "0.01", "half a cent rounds up");
  assert.equal(usdOfSides([["0", "0.05", 9], ["0", "1", 6]]), "0.00");
  assert.equal(usdOfSides([["1", null, 0], ["1", "1", 0]]), null, "an unpriced side");
  assert.equal(usdOfSides([["-1", "1", 0]]), null);
  assert.equal(usdOfSides([["1", "1e3", 0]]), null);
  assert.equal(usdOfSides([["1", "1", -1]]), null);
});

test("the market and holders reads take one canonical coin type; holders' limit is bounded, never clamped", () => {
  assert.equal(parseMarketCoin(new URLSearchParams({ coin: "0x2::sui::SUI" })), `0x${"0".repeat(63)}2::sui::SUI`);
  assert.equal(parseMarketCoin(new URLSearchParams({ coin: COIN })), COIN);
  for (const bad of ["", "coin=nope", `coin=${COIN}&coin=${COIN}`]) assert.throws(() => parseMarketCoin(new URLSearchParams(bad)), invalid("coin"), bad);
  assert.equal(parseHoldersLimit(new URLSearchParams()), HOME_HOLDERS_DEFAULT);
  assert.equal(parseHoldersLimit(new URLSearchParams("limit=100")), 100);
  for (const bad of ["limit=0", "limit=101", "limit=1.5", "limit=x", "limit=5&limit=6"]) assert.throws(() => parseHoldersLimit(new URLSearchParams(bad)), invalid("limit"), bad);
  assert.equal(socialHomeMarketPath(COIN), `/api/social/home/market?coin=${encodeURIComponent(COIN)}`);
  assert.equal(socialHomeHoldersPath(COIN), `/api/social/home/holders?coin=${encodeURIComponent(COIN)}`);
  assert.equal(socialHomeHoldersPath(COIN, 100), `/api/social/home/holders?coin=${encodeURIComponent(COIN)}&limit=100`);
});

test("gap 7: a chart page is one span of at most 30 days, at least $1,000 for big trades", () => {
  const params = (extra: string) => new URLSearchParams(`coin=${encodeURIComponent(COIN)}&from_ms=1000&to_ms=5000${extra}`);
  assert.deepEqual(parseChartTradesQuery(params("")), { coinType: COIN, fromMs: 1000, toMs: 5000, minUsd: HOME_BIG_TRADE_USD });
  assert.equal(parseChartTradesQuery(params("&min_usd=25000")).minUsd, 25_000);
  assert.throws(() => parseChartTradesQuery(params("&min_usd=999")), invalid("min_usd"));
  assert.throws(() => parseChartTradesQuery(new URLSearchParams(`coin=${encodeURIComponent(COIN)}&from_ms=5000&to_ms=5000`)), invalid("from_ms"));
  assert.throws(() => parseChartTradesQuery(new URLSearchParams(`coin=${encodeURIComponent(COIN)}&from_ms=0&to_ms=${31 * 86_400_000}`)), invalid("from_ms"));
  assert.throws(() => parseChartTradesQuery(new URLSearchParams(`coin=${encodeURIComponent(COIN)}&to_ms=5000`)), invalid("from_ms"));
  assert.equal(socialHomeChartTradesPath(COIN, 1, 2, true), `/api/social/me/home/trades?coin=${encodeURIComponent(COIN)}&from_ms=1&to_ms=2`);
  // The viewer's own trades keep every trade: a `min_usd` there is refused, never silently ignored.
  assert.equal(parseChartTradesQuery(params(""), true).minUsd, HOME_BIG_TRADE_USD);
  assert.throws(() => parseChartTradesQuery(params("&min_usd=5000"), true), invalid("min_usd"));
  assert.equal(parseChartTradesQuery(params("&creator=1")).creator, true);
  assert.throws(() => parseChartTradesQuery(params("&creator=1&min_usd=5000")), invalid("min_usd"));
  assert.throws(() => parseChartTradesQuery(params("&creator=1"), true), invalid("creator"));
  for (const bad of ["&creator=0", "&creator=", "&creator=1&creator=1"]) assert.throws(() => parseChartTradesQuery(params(bad)), invalid("creator"), bad);
});

test("gap 3: the average entry is the basis over the tokens held, twelve significant digits", () => {
  // $12.40 for 400 tokens of 9 decimals: 3.1 cents each.
  assert.equal(averageEntryUsd("12.40", "400000000000", 9), "0.031");
  assert.equal(averageEntryUsd("1.00", "3000000000", 9), "0.333333333333");
  assert.equal(averageEntryUsd("0.00", "1", 9), null);
  assert.equal(averageEntryUsd("12.4", "1", 9), null);
});

test("gap 6: `held` ranks the most holders first, a coin without a count last, and its cursor carries the count", () => {
  const rankable = (coinType: string, holders: number | null, volume = 0): Rankable => ({
    coinType, score: 0, inputs: { breadth: 0, activity: 0, recency: 0, volume }, latestMs: null, launchedMs: null, holders,
  });
  const coins = [rankable("a", 10), rankable("b", null), rankable("c", 40), rankable("d", 10, 5), rankable("e", 2)];
  assert.deepEqual([...coins].sort(homeOrder("held")).map((coin) => coin.coinType), ["c", "d", "a", "e", "b"]);
  const first = pageOf(coins, "held", null, 2);
  assert.deepEqual(first.page.map((coin) => coin.coinType), ["c", "d"]);
  const next = decodeHomeCursor(first.nextCursor!, "held");
  assert.equal(next.holders, 10);
  assert.deepEqual(pageOf(coins, "held", next, 2).page.map((coin) => coin.coinType), ["a", "e"]);
  assert.equal(parseHomeQuery(new URLSearchParams("sort=held")).sort, "held");
  assert.equal(HOME_DEFAULT_QUERY.sort, "relevant");
  // A cursor written before `held` (version 2) still reads for the other orders, never for `held`.
  const older = encodeCursor("discover", [2, "newest", "z::z::Z", 0, 0, 0, 0, 0, null, 5]);
  assert.deepEqual([decodeHomeCursor(older, "newest").launchedMs, decodeHomeCursor(older, "newest").holders], [5, null]);
  assert.throws(() => decodeHomeCursor(encodeCursor("discover", [2, "held", "z::z::Z", 0, 0, 0, 0, 0, null, 5]), "held"), invalid("cursor"));
  const encoded = encodeHomeCursor({ sort: "newest", coinType: "z::z::Z", score: 0, breadth: 0, activity: 0, recency: 0, volume: 0, latestMs: null, launchedMs: 5 });
  assert.equal(decodeHomeCursor(encoded, "newest").holders, null);
});

test("the holders read answers a thesis post, its age and its rockets only when why=1 asks", () => {
  assert.equal(parseHoldersWhy(new URLSearchParams()), false);
  assert.equal(parseHoldersWhy(new URLSearchParams("why=1")), true);
  /* Only "1". A caller sending why=0 or why=true has misread the contract, and answering it as
     false would hide that: the three fields would be missing with no error to explain why. */
  for (const bad of ["why=0", "why=true", "why=", "why=1&why=1"]) {
    assert.throws(() => parseHoldersWhy(new URLSearchParams(bad)), invalid("why"), bad);
  }
  /* The query shape, not just the mapping: PostgreSQL computes a selected expression whether or
     not the caller reads it, so a plain read must not carry the correlated rockets subquery at
     all. This is the only place that can be checked -- the shape is invisible in the response. */
  assert.equal(HOLDER_WHYS_PLAIN_SQL.includes("social_reactions"), false);
  assert.equal(HOLDER_WHYS_PLAIN_SQL.includes("created_at_ms"), false);
  assert.equal(HOLDER_WHYS_SQL.includes("social_reactions"), true);
  for (const sql of [HOLDER_WHYS_PLAIN_SQL, HOLDER_WHYS_SQL]) assert.equal(sql.includes("w.text"), true);
});

test("exits and insights are independent opt-ins and reject invalid or repeated flags", () => {
  for (const [name, parse] of [["exits", parseHoldersExits], ["insights", parseCoinInsights], ["buys", parseHoldersBuys]] as const) {
    assert.equal(parse(new URLSearchParams()), false);
    assert.equal(parse(new URLSearchParams(name + "=1")), true);
    for (const value of ["0", "", "true", "1&" + name + "=1"]) {
      assert.throws(() => parse(new URLSearchParams(name + "=" + value)), invalid(name));
    }
  }
  const both = new URLSearchParams(socialHomeHoldersPath(COIN, 10, { exits: true, insights: true }).split("?")[1]);
  assert.ok(parseHoldersExits(both) && parseCoinInsights(both) && !parseHoldersWhy(both));
});

test("the holders path asks for buys only when told to", () => {
  const params = (options: Parameters<typeof socialHomeHoldersPath>[2]) => new URLSearchParams(socialHomeHoldersPath(COIN, 10, options).split("?")[1]);
  assert.equal(params({}).has("buys"), false);
  assert.equal(parseHoldersBuys(params({ buys: true })), true);
  assert.equal(parseHoldersExits(params({ buys: true })), false);
});

test("an account's wallets are the ones the primary names now, and only while the replica groups the same", () => {
  const [a, b, unlinked, anon, k1, k2] = ["0xa", "0xb", "0xc", "0xd", "0xk1", "0xk2"];
  const rows = [
    { who: "a:maya", account_id: "maya", wallet: a }, // the replica still groups the unlinked wallet under Maya
    { who: "a:kim", account_id: "kim", wallet: k1 }, // both agree on two wallets
    { who: "a:leo", account_id: "leo", wallet: b }, // private
    { who: "a:gone", account_id: "gone", wallet: "0xe" }, // shares, but the primary names no wallet of it
    { who: `w:${anon}`, account_id: null, wallet: anon },
  ];
  const named = [{ account_id: "maya", address: a }, { account_id: "kim", address: k2 }, { account_id: "kim", address: k1 }, { account_id: "leo", address: b }];
  const shown = [{ account_id: "maya", address: a }, { account_id: "maya", address: unlinked }, { account_id: "kim", address: k1 }, { account_id: "kim", address: k2 }, { account_id: "leo", address: b }, { account_id: "gone", address: "0xe" }];
  const walletsOf = walletsOfHolders(rows, new Set(["maya", "kim", "gone"]), named, shown);
  assert.deepEqual([...walletsOf].map(([who, wallets]) => [who, [...wallets].sort()]), [["a:kim", [k1, k2]], [`w:${anon}`, [anon]]]);
  // Once the replica has caught up, Maya's figures come back.
  assert.deepEqual([...walletsOfHolders(rows, new Set(["maya"]), named, named).get("a:maya") ?? []], [a]);
});

test("a commitment pays only for a claim of the same wallet and sale that delivered tokens", () => {
  const fill = (kind: string, actor: string, coin_amount: string | null, presale_id = "0xsale") =>
    ({ kind, actor, coin_amount, presale_id, asset_id: "0xsale" }) as Parameters<typeof payingFills>[0][number];
  const fills = [
    fill("presale_commit", "0xa", null), fill("presale_claim", "0xa", "0"), // A: fully refunded
    fill("presale_commit", "0xb", null), fill("presale_claim", "0xb", "25"), // B: claimed tokens
    fill("presale_commit", "0xb", null, "0xother"), // B's commitment to another sale, never claimed
    fill("presale_claim", "0xc", null), fill("trade_buy", "0xc", "5"),
  ];
  assert.deepEqual(payingFills(fills).map((f) => `${f.kind}:${f.actor}:${f.presale_id}`), ["presale_commit:0xb:0xsale", "presale_claim:0xb:0xsale", "trade_buy:0xc:0xsale"]);
  // A row with no sale is keyed by its coin, as the book keys it; a commitment after the claim still counts (the cautious side).
  const curve = (kind: string, coin_amount: string | null) => ({ kind, actor: "0xd", coin_amount, presale_id: null, asset_id: "0xcoin" }) as Parameters<typeof payingFills>[0][number];
  assert.deepEqual(payingFills([curve("presale_claim", "7"), curve("presale_commit", null)]).map((f) => f.kind), ["presale_claim", "presale_commit"]);
  assert.deepEqual(payingFills([curve("presale_commit", null), { ...curve("presale_claim", "7"), asset_id: "0xelse" }]).map((f) => f.kind), ["presale_claim"]);
});

test("the first buy is the earliest buy or claim that delivered tokens", () => {
  const at = (kind: string, timestamp_ms: string, coin_amount: string | null = "5") => ({ kind, timestamp_ms, coin_amount }) as Parameters<typeof firstBuyMs>[0][number];
  assert.equal(firstBuyMs([]), null);
  assert.equal(firstBuyMs([at("trade_sell", "10"), at("presale_commit", "20")]), null);
  assert.equal(firstBuyMs([at("trade_buy", "300"), at("presale_claim", "200"), at("trade_sell", "100")]), 200);
  // A refund-only claim delivered nothing, and an unknown amount proves nothing.
  assert.equal(firstBuyMs([at("presale_claim", "100", "0"), at("trade_buy", "150", null), at("trade_buy", "400")]), 400);
});

test("the holders path asks for the why fields only when told to", () => {
  const coin = "0x2::sui::SUI";
  assert.equal(socialHomeHoldersPath(coin).includes("why="), false);
  assert.equal(socialHomeHoldersPath(coin, 10).includes("why="), false);
  assert.equal(new URLSearchParams(socialHomeHoldersPath(coin, 10, { why: true }).split("?")[1]).get("why"), "1");
});

const purchase = { asset_id: "sale", presale_id: "sale", actor: "0xa1", quote_amount: "0", quote_refund: null, coin_amount: "2000000", usd_value: "0.0006" };

test("average buy counts the dollars and tokens of filled purchases only", () => {
  const fill = { ...purchase, kind: "trade_buy" } as const;
  assert.equal(averageBuyUsd([fill], 6), "0.0003");
  const more = { ...fill, coin_amount: "8000000", usd_value: "0.0094" };
  const sale = { ...fill, kind: "trade_sell", usd_value: null } as const;
  assert.equal(averageBuyUsd([fill, sale, more], 6), "0.001");
  assert.equal(averageBuyUsd([sale], 6), null);
  assert.equal(averageBuyUsd([fill, { ...more, usd_value: null }], 6), null);
  assert.equal(averageBuyUsd([fill, { ...more, coin_amount: "0" }], 6), null);
  assert.equal(averageBuyUsd([fill, { ...more, kind: "trade_unresolved" }], 6), null);
  assert.equal(averageBuyUsd([fill, { ...more, accounting_complete: null }], 6), null);
  assert.equal(parseHoldersAverageBuy(new URLSearchParams()), false);
  assert.equal(parseHoldersAverageBuy(new URLSearchParams("avg_buy=1")), true);
  for (const bad of ["avg_buy=0", "avg_buy=1&avg_buy=1"]) {
    assert.throws(() => parseHoldersAverageBuy(new URLSearchParams(bad)), invalid("avg_buy"));
  }
});

test("average buy counts a presale claim at what its commitments paid, less the refund", () => {
  const commit = { ...purchase, kind: "presale_commit", quote_amount: "100", coin_amount: null, usd_value: "0.008" } as const;
  const claim = { ...purchase, kind: "presale_claim", quote_refund: "25", coin_amount: "20000000", usd_value: null } as const;
  // $0.008 less a quarter refunded is $0.006 for 20 tokens.
  assert.equal(averageBuyUsd([commit, claim], 6), "0.0003");
  const buy = { ...purchase, kind: "trade_buy", coin_amount: "20000000", usd_value: "0.01" } as const;
  assert.equal(averageBuyUsd([commit, claim, buy], 6), "0.0004");
  assert.equal(averageBuyUsd([commit, { ...claim, quote_refund: "100", coin_amount: "0" }, buy], 6), "0.0005", "a refund bought nothing");
  // Unknown, never free: no commitment read, one with no dollars, one stamped at none.
  assert.equal(averageBuyUsd([claim, buy], 6), null);
  assert.equal(averageBuyUsd([{ ...commit, usd_value: null }, claim, buy], 6), null);
  assert.equal(averageBuyUsd([{ ...commit, usd_value: "0" }, claim, buy], 6), null);
});

test("average buy takes a split buy at the wallet's net, never an unresolved trade without one", () => {
  const net = { ...purchase, kind: "trade_buy", transaction: "7:1", net: true, accounting_complete: true } as const;
  const unresolved = { ...purchase, kind: "trade_unresolved", transaction: "7:1", net: true, coin_amount: null, usd_value: null, accounting_complete: false } as const;
  assert.equal(averageBuyUsd([unresolved, net], 6), "0.0003");
  assert.equal(averageBuyUsd([{ ...unresolved, transaction: "7:2" }, net], 6), null, "another transaction");
  assert.equal(averageBuyUsd([{ ...unresolved, actor: "0xb2" }, net], 6), null, "another wallet");
  assert.equal(averageBuyUsd([unresolved, { ...net, net: false }], 6), null, "a single fill is not the net of the route");
  assert.equal(averageBuyUsd([unresolved, { ...net, accounting_complete: false }], 6), null);
});

test("holder ranks are opt-in and bounded without revealing account identifiers", () => {
  assert.equal(parseAfterRank(new URLSearchParams()), undefined);
  for (const n of [0, 50, 999]) {
    const url = new URL(socialHomeHoldersPath(COIN, 50, { afterRank: n }), "https://example.test");
    assert.equal(parseAfterRank(url.searchParams), n);
  }
  for (const raw of ["", "-1", "01", "1.5", "1000", "1&after_rank=2"]) {
    assert.throws(() => parseAfterRank(new URLSearchParams("after_rank=" + raw)));
  }
});
