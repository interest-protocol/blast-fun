import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { createPoolNetHold, poolNetsUsd, poolNetsWithin, readPoolNets, type PoolSidesRow } from "./pool-sides.ts";

const USDC = "0xusdc::usdc::USDC";
const pool = (over: Partial<PoolSidesRow>): PoolSidesRow => ({
  coin_type: "0x1::joey::JOEY", pool_key: "blast_curve:0xa", quote_type: SUI_COIN_TYPE, quote_decimals: 9, quote_usd: "2", written: true,
  buy_quote: "0", sell_quote: "0", ...over,
});

test("a coin's net sums every pool's buys less its sells, each quote at its price", () => {
  const nets = poolNetsUsd([
    // The curve before graduation: 3 SUI bought, 1 SUI sold.
    pool({ buy_quote: "3000000000", sell_quote: "1000000000" }),
    // Its Cetus pool since: 0.5 SUI bought, 4 SUI sold.
    pool({ pool_key: "cetus:0xb", buy_quote: "500000000", sell_quote: "4000000000" }),
    // A USDC pool: 10 USDC bought.
    pool({ pool_key: "bluefin:0xc", quote_type: USDC, quote_decimals: 6, quote_usd: "1.0001", buy_quote: "10000000" }),
  ]);
  // SUI: 3.5 bought − 5 sold = −1.5 SUI = −$3.00; USDC: +$10.001. Net $7.001.
  assert.equal(nets.get("0x1::joey::JOEY"), "7.00");
});

test("nets round to the cent half away from zero, and a quiet window is a known zero, never -0.00", () => {
  const one = (buy: string, sell: string) => poolNetsUsd([pool({ quote_usd: "1", buy_quote: buy, sell_quote: sell })]).get("0x1::joey::JOEY");
  assert.equal(one("5000000", "0"), "0.01");
  assert.equal(one("0", "5000000"), "-0.01");
  assert.equal(one("0", "4999999"), "0.00");
  assert.equal(one("0", "0"), "0.00");
});

test("an unpriced quote that moved makes the net unknown; one whose sides cancel does not", () => {
  const nets = poolNetsUsd([
    pool({ coin_type: "0x1::a::A", buy_quote: "1000000000" }),
    pool({ coin_type: "0x1::a::A", pool_key: "cetus:0xu", quote_type: USDC, quote_decimals: 6, quote_usd: null, sell_quote: "1" }),
    pool({ coin_type: "0x1::b::B", buy_quote: "1000000000" }),
    pool({ coin_type: "0x1::b::B", pool_key: "cetus:0xv", quote_type: USDC, quote_decimals: null, quote_usd: null, buy_quote: "7", sell_quote: "7" }),
  ]);
  assert.equal(nets.get("0x1::a::A"), null);
  assert.equal(nets.get("0x1::b::B"), "2.00");
});

test("a pool blast-infra never wrote adds nothing, and a coin with none written has no net here", () => {
  const nets = poolNetsUsd([
    pool({ coin_type: "0x1::a::A", buy_quote: "1000000000" }),
    pool({ coin_type: "0x1::a::A", pool_key: "cetus:0xnew", written: false }),
    pool({ coin_type: "0x1::t::T", pool_key: "cetus:0xtracked", written: false }),
  ]);
  assert.deepEqual([...nets], [["0x1::a::A", "2.00"]]);
});

test("a malformed amount (a sell side below zero) is unknown, never a guess", () => {
  assert.equal(poolNetsUsd([pool({ sell_quote: "-5" })]).get("0x1::joey::JOEY"), null);
});

test("the read cuts the window at its first whole minute, asks for each coin's tracked pools and reads nothing for no coins", async () => {
  const calls: unknown[][] = [];
  const db = { read: async (_text: string, values: unknown[]) => { calls.push(values); return { rows: [] }; } } as unknown as ReadableDatabase;
  assert.deepEqual(await readPoolNets(db, [], "1h", 0), new Map());
  assert.equal(calls.length, 0);
  const tracked = trackedPoolCoins()[0]!;
  const toMs = 1_800_000_030_000;
  await readPoolNets(db, ["0x1::joey::JOEY", tracked.coinType, "0x1::joey::JOEY"], "1h", toMs);
  const [coins, trackedCoins, trackedKeys, trackedQuotes, fromMs, to] = calls[0]!;
  assert.deepEqual(coins, ["0x1::joey::JOEY", tracked.coinType]);
  assert.deepEqual(trackedKeys, tracked.poolKeys, "the chart pool and the second one");
  assert.ok((trackedCoins as string[]).every((coinType) => coinType === tracked.coinType));
  assert.ok((trackedQuotes as string[]).every((quote) => quote === tracked.quote.coinType));
  // 1h before 30 s past a minute: the first minute that starts at or after it.
  assert.equal(fromMs, 1_800_000_030_000 - 3_600_000 + 30_000);
  assert.equal(to, toMs);
});

test("a quote priced at zero is unpriced: the net is unknown, never a quiet 0.00", () => {
  assert.equal(poolNetsUsd([pool({ quote_usd: "0", buy_quote: "1000000000" })]).get("0x1::joey::JOEY"), null);
  assert.equal(poolNetsUsd([pool({ quote_usd: "0.000", sell_quote: "1" })]).get("0x1::joey::JOEY"), null);
});

test("a pool that reaches the read twice, its quote type written two ways, counts once", () => {
  const nets = poolNetsUsd([pool({ buy_quote: "1000000000" }), pool({ quote_type: "0x2::sui::SUI", buy_quote: "1000000000" })]);
  assert.equal(nets.get("0x1::joey::JOEY"), "2.00");
});

test("a sides read past its budget serves each coin's last good net per window, and its late answer refills the hold", async () => {
  let now = 1_800_000_000_000;
  const hold = createPoolNetHold({ now: () => now });
  const coins = ["0x1::a::A", "0x1::b::B"];
  const answered = await poolNetsWithin(hold, "24h", coins, 100, async () => new Map([["0x1::a::A", "5.00"], ["0x1::b::B", null]]), 50);
  assert.deepEqual(answered, { answered: true, nets: new Map([["0x1::a::A", { netUsd: "5.00", asOfMs: 100 }], ["0x1::b::B", { netUsd: null, asOfMs: 100 }]]) });
  // A miss: A keeps its net and the time it was counted to; B had no good net, so it stays unknown; another window holds nothing.
  let land!: (nets: ReadonlyMap<string, string | null>) => void;
  const late = new Promise<ReadonlyMap<string, string | null>>((resolve) => { land = resolve; });
  const missed = await poolNetsWithin(hold, "24h", coins, 200, () => late, 1);
  assert.deepEqual(missed, { answered: false, nets: new Map([["0x1::a::A", { netUsd: "5.00", asOfMs: 100 }]]) });
  assert.deepEqual((await poolNetsWithin(hold, "1h", coins, 200, async () => { throw new Error("down"); }, 50)).nets, new Map());
  land(new Map([["0x1::a::A", "-1.00"], ["0x1::b::B", "2.00"]]));
  await new Promise<void>((resolve) => { setImmediate(resolve); });
  assert.deepEqual(hold.held("24h", coins, 200), new Map([["0x1::a::A", { netUsd: "-1.00", asOfMs: 200 }], ["0x1::b::B", { netUsd: "2.00", asOfMs: 200 }]]));
  // An older read landing later never replaces a newer net.
  hold.remember("24h", new Map([["0x1::a::A", "9.00"]]), 150);
  assert.equal(hold.held("24h", coins, 200).get("0x1::a::A")?.netUsd, "-1.00");
  now += 30_001;
  // lru-cache reads its clock at most once a millisecond.
  await new Promise<void>((resolve) => { setTimeout(resolve, 5); });
  assert.deepEqual(hold.held("24h", coins, 200), new Map(), "the hold lasts 30 s");
});

test("a page that finds its window and coins still being read starts no second read and serves the hold", async () => {
  const hold = createPoolNetHold();
  hold.remember("24h", new Map([["0x1::a::A", "3.00"]]), 100);
  let land!: (nets: ReadonlyMap<string, string | null>) => void;
  const late = new Promise<ReadonlyMap<string, string | null>>((resolve) => { land = resolve; });
  let reads = 0;
  const read = (nets: Promise<ReadonlyMap<string, string | null>>) => () => { reads += 1; return nets; };
  assert.equal((await poolNetsWithin(hold, "24h", ["0x1::a::A"], 200, read(late), 1)).answered, false);
  const busy = await poolNetsWithin(hold, "24h", ["0x1::a::A"], 300, read(late), 50);
  assert.deepEqual([reads, busy], [1, { answered: false, nets: new Map([["0x1::a::A", { netUsd: "3.00", asOfMs: 100 }]]) }]);
  assert.equal((await poolNetsWithin(hold, "1h", ["0x1::a::A"], 300, read(Promise.resolve(new Map())), 50)).answered, true, "another window reads");
  land(new Map([["0x1::a::A", "4.00"]]));
  await new Promise<void>((resolve) => { setImmediate(resolve); });
  const next = await poolNetsWithin(hold, "24h", ["0x1::a::A"], 400, read(Promise.resolve(new Map([["0x1::a::A", "5.00"]]))), 50);
  assert.deepEqual([reads, next.answered, hold.held("24h", ["0x1::a::A"], 400).get("0x1::a::A")?.netUsd], [3, true, "5.00"], "once it lands, the next page reads again");
});

test("a late sides read keeps the process slot across different windows and coin sets until it settles", async () => {
  const hold = createPoolNetHold({ maxReads: 1 });
  const coin = "0x1::b::B";
  hold.remember("1h", new Map([[coin, "3.00"]]), 100);
  const late = Promise.withResolvers<ReadonlyMap<string, string | null>>();
  const first = await poolNetsWithin(hold, "24h", ["0x1::a::A"], 200, () => late.promise, 1);
  assert.equal(first.answered, false);

  let reads = 0;
  const read = async () => {
    reads += 1;
    return new Map([[coin, "4.00"]]);
  };
  const busy = await poolNetsWithin(hold, "1h", [coin], 300, read, 50);
  assert.deepEqual(busy, { answered: false, nets: new Map([[coin, { netUsd: "3.00", asOfMs: 100 }]]) });
  assert.equal(reads, 0, "at capacity the next request never starts its read");

  late.reject(new Error("replica unavailable"));
  await new Promise<void>((resolve) => { setImmediate(resolve); });
  const next = await poolNetsWithin(hold, "1h", [coin], 400, read, 50);
  assert.deepEqual(next, { answered: true, nets: new Map([[coin, { netUsd: "4.00", asOfMs: 400 }]]) });
  assert.equal(reads, 1, "a failed read also releases the slot when it settles");
});

test("a quote the indexer has no metadata for takes its curated decimals", () => {
  const tracked = trackedPoolCoins()[0]!;
  const atoms = (10n ** BigInt(tracked.quote.decimals)).toString();
  const nets = poolNetsUsd([pool({ quote_type: tracked.quote.coinType, quote_decimals: null, quote_usd: "1", buy_quote: atoms })]);
  assert.equal(nets.get("0x1::joey::JOEY"), "1.00");
  assert.equal(poolNetsUsd([pool({ quote_type: "0xnone::q::Q", quote_decimals: null, buy_quote: "1" })]).get("0x1::joey::JOEY"), null, "an unknown quote stays unpriced");
});

test("a page never takes a held net counted after its own clock; the net stays held for later pages", async () => {
  const hold = createPoolNetHold();
  hold.remember("1h", new Map([["0x1::a::A", "4.00"]]), 500);
  const missed = await poolNetsWithin(hold, "1h", ["0x1::a::A"], 400, async () => { throw new Error("down"); }, 50);
  assert.deepEqual(missed, { answered: false, nets: new Map() });
  assert.deepEqual(hold.held("1h", ["0x1::a::A"], 500), new Map([["0x1::a::A", { netUsd: "4.00", asOfMs: 500 }]]));
});

test("a page with a coin no sides read answered for waits longer; one whose coins were all answered does not, a coin without a net included", async () => {
  const hold = createPoolNetHold();
  const coins = ["0x1::a::A", "0x1::none::NONE"];
  const slow = (net: string) => async () => {
    await new Promise<void>((resolve) => { setTimeout(resolve, 30); });
    return new Map([["0x1::a::A", net]]);
  };
  const first = await poolNetsWithin(hold, "24h", coins, 100, slow("5.00"), 1, 5_000);
  assert.equal(first.nets.get("0x1::a::A")?.netUsd, "5.00", "the first look has it");
  const next = await poolNetsWithin(hold, "24h", coins, 200, slow("7.00"), 1, 5_000);
  assert.deepEqual(next, { answered: false, nets: new Map([["0x1::a::A", { netUsd: "5.00", asOfMs: 100 }]]) });
});
