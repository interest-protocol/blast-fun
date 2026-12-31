import assert from "node:assert/strict";
import test from "node:test";
import { marketPools } from "@blast/server/config/exact-pool.ts";
import { legacyCoinMarket, legacyFdvUsd, newestSupplies, publishTimes, readCirculatingNow, supplyOf, trackedPoolLiquidity, trackedPoolMarketOf, trackedPoolPriceUsd } from "./legacy-fdv.ts";

test("values Wheels at the on-chain Bluefin close and rounds once after converting to USD", () => {
  const wheelsSupply = 981840660133807896n;
  const wheelsPrice = "62776416296676013";

  assert.equal(legacyFdvUsd(wheelsPrice, wheelsSupply, "2.5"), "28427.23");
  assert.equal(legacyFdvUsd(62776416296676013, wheelsSupply, "2.5"), null);
  assert.equal(legacyFdvUsd("x62776416296676013", wheelsSupply, "2.5"), null);
  assert.equal(legacyFdvUsd("62776416296676013x", wheelsSupply, "2.5"), null);
  assert.equal(legacyFdvUsd("340282366920938463463374607431768211456", wheelsSupply, "2.5"), null);
  assert.equal(legacyFdvUsd("0", wheelsSupply, "2.5"), null);
  assert.equal(legacyFdvUsd(wheelsPrice, wheelsSupply, "0"), null);
  assert.equal(legacyFdvUsd(wheelsPrice, wheelsSupply, "n/a"), null);
});

test("values circulating supply after subtracting the burn balance and keeps FDV separate", () => {
  const pool = { current_sqrt_price: "9223372036854775808" }; // 0.25 SUI per token
  const info = { supply: 4_000_000_000n, description: undefined };

  const { market, fdv } = legacyCoinMarket(pool, info, "1000000000", "2.5");
  assert.equal(market.circulatingSupplyAtoms, "3000000000");
  assert.equal(market.marketCapUsd, "1.875");
  assert.equal(fdv, "2.50");
  assert.equal(legacyCoinMarket(pool, info, "0", "2.5").market.marketCapUsd, "2.5");
  assert.equal(legacyCoinMarket(pool, info, "4000000000", "2.5").market.marketCapUsd, "0");
  assert.equal(legacyCoinMarket(pool, info, "4000000001", "2.5").market.marketCapUsd, undefined);
  assert.equal(legacyCoinMarket(pool, info, undefined, "2.5").market.marketCapUsd, undefined);
  assert.equal(legacyCoinMarket(pool, undefined, "0", "2.5").market.marketCapUsd, undefined);
});

test("quotes each whole tracked coin in USD using its own decimals", () => {
  const { market } = legacyCoinMarket({ current_sqrt_price: "9223372036854775808" }, undefined, undefined, null);
  assert.equal(trackedPoolPriceUsd(market.price, "2.5", 6), "0.000625");
  assert.equal(trackedPoolPriceUsd(market.price, "2.5", 9), "0.625");
  assert.equal(trackedPoolPriceUsd(market.price, null, 6), undefined);
  assert.equal(trackedPoolPriceUsd(market.price, "0", 6), undefined);
  assert.equal(trackedPoolPriceUsd(undefined, "2.5", 6), undefined);
});

test("tracked snapshots keep the older price observation and retain supply on price failure", () => {
  const info = { supply: 4_000_000n, description: undefined };
  const { market } = legacyCoinMarket({ current_sqrt_price: "9223372036854775808" }, info, "1000000", null);
  const sui = { priceUsd: "2.5", asOfMs: 1_000 };
  const supply = { totalSupplyAtoms: "4000000", circulatingSupplyAtoms: "3000000" };

  assert.deepEqual(trackedPoolMarketOf(market, 6, sui, 2_000), {
    ...supply,
    price: { priceUsd: "0.000625", asOfMs: 1_000 },
  });
  assert.deepEqual(trackedPoolMarketOf(market, 6, sui, 3_000)?.price, { priceUsd: "0.000625", asOfMs: 1_000 });
  assert.deepEqual(trackedPoolMarketOf(market, 6, sui, 900)?.price, { priceUsd: "0.000625", asOfMs: 900 });
  assert.deepEqual(trackedPoolMarketOf(market, 6, null, 2_000), { ...supply, price: undefined });
  assert.deepEqual(trackedPoolMarketOf(market, 6, sui, undefined), { ...supply, price: undefined });
  assert.deepEqual(trackedPoolMarketOf(supply, 6, sui, 2_000), { ...supply, price: undefined });
  assert.equal(trackedPoolMarketOf({}, 6, null, undefined), undefined);
});

test("an eight-decimal coin paired with USDC uses six quote decimals for price, FDV and market cap", () => {
  const pool = { current_sqrt_price: (20n << 64n).toString() };
  const supply = { supply: 10_000_000_000n, description: undefined };
  const { market, fdv } = legacyCoinMarket(pool, supply, "1000000000", "1", 6);
  assert.equal(fdv, "4000000.00");
  assert.equal(market.marketCapUsd, "3600000");
  assert.deepEqual(trackedPoolMarketOf(market, 8, { priceUsd: "1", asOfMs: 1_000 }, 2_000, 6)?.price, {
    priceUsd: "40000",
    asOfMs: 1_000,
  });
});

test("reads each coin's publish time once, shares a read in flight and retries a miss after ten minutes", async () => {
  let clock = 0;
  const reads: string[] = [];
  const answers = new Map<string, number | null | Error>([["A", 1_700_000_000_000], ["B", new Error("node")], ["C", null]]);
  const times = publishTimes(async (coinType) => {
    reads.push(coinType);
    const answer = answers.get(coinType);
    if (answer instanceof Error) throw answer;
    return answer ?? null;
  }, () => clock);

  const [first, second] = await Promise.all([times(["A", "B", "C"]), times(["A"])]);
  assert.deepEqual([...first], [["A", 1_700_000_000_000]]);
  assert.deepEqual([...second], [["A", 1_700_000_000_000]]);
  assert.deepEqual(reads, ["A", "B", "C"]);

  answers.set("B", 1_600_000_000_000);
  clock = 599_999;
  assert.deepEqual([...await times(["A", "B", "C"])], [["A", 1_700_000_000_000]]);
  assert.deepEqual(reads, ["A", "B", "C"]);
  clock = 600_000;
  assert.deepEqual([...await times(["A", "B"])], [["A", 1_700_000_000_000], ["B", 1_600_000_000_000]]);
  assert.deepEqual(reads, ["A", "B", "C", "B"]);
});

test("a coin keeps its last whole supply for ten minutes while Sui answers late or in part", () => {
  const last = { total: "100", burned: "10", asOfMs: 1_000 };

  assert.deepEqual(supplyOf(100n, "10", 1_000, undefined), last);
  assert.deepEqual(supplyOf(undefined, undefined, 2_000, last), last);
  // Fifty minted straight to 0x0: the new burn balance never goes with the old total.
  assert.deepEqual(supplyOf(undefined, "60", 2_000, last), last);
  assert.deepEqual(supplyOf(150n, undefined, 2_000, last), last);
  assert.deepEqual(supplyOf(150n, "60", 2_000, last), { total: "150", burned: "60", asOfMs: 2_000 });
  assert.deepEqual(supplyOf(0n, "0", 2_000, last), { total: "0", burned: "0", asOfMs: 2_000 });
  assert.deepEqual(supplyOf(undefined, undefined, 600_999, last), last);
  assert.equal(supplyOf(undefined, undefined, 601_000, last), undefined);
  assert.equal(supplyOf(150n, undefined, 2_000, undefined), undefined);
  // More burned than was ever minted is two answers that do not belong together.
  assert.deepEqual(supplyOf(100n, "101", 2_000, last), last);
});

test("another process's answer never replaces a coin's newer supply or drops a coin", () => {
  const at = (asOfMs: number) => ({ total: "100", burned: "10", asOfMs });
  assert.deepEqual(newestSupplies({ A: at(3), B: at(3), C: at(3) }, { A: at(2), B: at(4) }), { A: at(3), B: at(4), C: at(3) });
  assert.deepEqual(newestSupplies({}, { A: at(2) }), { A: at(2) });
});

test("a tracked pool's liquidity is both of its balances in dollars, or nothing", () => {
  const coin = { poolKey: "cetus:0x1", decimals: 9, quote: { decimals: 9 } } as Parameters<typeof trackedPoolLiquidity>[1];
  const fields = { coin_a: "2000000000000", coin_b: "30000000000" };
  // 2,000 coins at $0.005 and 30 SUI at $0.50.
  assert.deepEqual(trackedPoolLiquidity(fields, coin, "0.005", "0.5", 7), { poolKey: "cetus:0x1", usd: "25.00", asOfMs: 7 });
  assert.equal(trackedPoolLiquidity({ coin_a: "1" }, coin, "0.005", "0.5", 7), undefined);
  assert.equal(trackedPoolLiquidity(fields, coin, undefined, "0.5", 7), undefined, "never half a pool");
  assert.equal(trackedPoolLiquidity(fields, coin, "0.005", undefined, 7), undefined);
  assert.equal(trackedPoolLiquidity(null, coin, "0.005", "0.5", 7), undefined);
});

test("the coins in circulation now are what one recent checkpoint says, or nothing", async () => {
  const coin = marketPools()[0]!;
  const now = Date.parse("2026-12-31T10:00:30.000Z");
  const read = (change: Readonly<{ timestamp?: string; supply?: string | null; burned?: string; decimals?: number; errors?: object[]; coinType?: string }> = {}) => {
    const { timestamp = "2026-12-31T10:00:00.000Z", supply = "1000", burned = "250", decimals = coin.decimals, errors, coinType = coin.coinType } = change;
    const data = { checkpoint: { timestamp, query: { coinMetadata: { decimals, supply }, address: { balance: { totalBalance: burned } } } } };
    return readCirculatingNow(coinType, { query: async () => ({ data, errors }) } as unknown as NonNullable<Parameters<typeof readCirculatingNow>[1]>, () => now);
  };
  assert.equal(await read(), "750");
  assert.equal(await read({ timestamp: "2026-12-31T09:59:59.999Z" }), null, "a node that stands still");
  assert.equal(await read({ supply: null }), null);
  assert.equal(await read({ burned: "1001" }), null);
  assert.equal(await read({ decimals: coin.decimals + 1 }), null);
  assert.equal(await read({ errors: [{ message: "half an answer" }] }), null);
  assert.equal(await read({ coinType: "0x9::nobody::NOBODY" }), null);
});
