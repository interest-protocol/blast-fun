import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, replaceEqualDeep } from "@tanstack/react-query";
import { QueryRefusal, QueryTransientError } from "#web/lib/query/client.ts";
import { keepSaleProgress, marketRetryDelay, retainMarketValues, retryMarketRead } from "./market-refresh";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { observedHomePrice } from "@blast/server/modules/social/home/coins.ts";

test("Home retains quiet-pool observations and real zero, with their actual timestamps", () => {
  assert.deepEqual(observedHomePrice("0.2", "1000", 600_000), { price: "0.2", asOfMs: 1000 });
  assert.deepEqual(observedHomePrice("0", "1000", 600_000), { price: "0", asOfMs: 1000 });
  for (const price of [null, "-1", "NaN", "Infinity", ""]) assert.equal(observedHomePrice(price, "1000", 600_000), null);
  assert.equal(observedHomePrice("1", "700000", 600_000), null);
});

test("partial market failures keep observed values without giving them a fresh timestamp", () => {
  const before = { presale_id: "a", coin_type: "type-a", lifecycle: "migrated", price_usd: "0", price_as_of_ms: 1000, fdv_usd: "0", change_24h_bps: 0, change_24h_from_ms: 900 } as HomeCoin;
  const missing = { ...before, price_usd: null, price_as_of_ms: null, fdv_usd: null, change_24h_bps: null, change_24h_from_ms: undefined };
  const held = retainMarketValues({ coins: [before], as_of: { timestamp_ms: 1500 } }, { coins: [missing], as_of: { timestamp_ms: 1600 } });
  assert.deepEqual(held.coins, [{ ...before, retainedMarketAsOf: 1500 }]);
  assert.deepEqual(retainMarketValues(held, { coins: [missing], as_of: { timestamp_ms: 1700 } }).coins, held.coins);
  const inputs = { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: null, baselines_until_ms: 2000 };
  const fullDay = { ...before, change_24h_from_ms: undefined, live_inputs: { ...inputs, open_24h_usd: "1", open_24h_until_ms: 1800, price_checkpoint: 4 } };
  const next = { ...missing, change_24h_from_ms: 1200, live_inputs: { ...inputs, open_24h_usd: "2", open_24h_until_ms: 1900, baselines_until_ms: 2100 } };
  const kept = retainMarketValues({ coins: [fullDay] }, { coins: [next] });
  assert.deepEqual(kept.coins[0]!.live_inputs, fullDay.live_inputs);
  assert.equal(kept.coins[0]!.change_24h_from_ms, undefined);
  assert.equal(retainMarketValues({ coins: [before] }, { coins: [{ ...missing, coin_type: "different" }] }).coins[0]!.price_usd, null);
  assert.equal(retainMarketValues({ coins: [before] }, { coins: [{ ...missing, lifecycle: "open" }] }).coins[0]!.price_usd, null);
});

test("partial market failures retain each standalone coin's own observed price", () => {
  const native = (coin_type: string, price_usd: string, price_as_of_ms: number) => ({
    presale_id: null, coin_type, lifecycle: "migrated", price_usd, price_as_of_ms,
    fdv_usd: null, change_24h_bps: null,
  }) as HomeCoin;
  const before = [native("type-cetus", "0.25", 1000), native("type-bluefin", "0.75", 2000)];
  const missing = before.map(coin => ({ ...coin, price_usd: null, price_as_of_ms: null }));
  assert.deepEqual(retainMarketValues({ coins: before }, { coins: missing }).coins, before.map(coin => ({ ...coin, retainedMarketAsOf: null })));
});

test("market retries are bounded, respect Retry-After and refuse auth retries", () => {
  const rate = new QueryRefusal("rate_limited", { httpStatus: 429, retryAfterSeconds: 25 });
  assert.equal(retryMarketRead(0, rate), true);
  assert.equal(marketRetryDelay(0, rate), 25_000);
  assert.equal(retryMarketRead(3, rate), false);
  assert.equal(retryMarketRead(0, new QueryRefusal("auth", { httpStatus: 401 })), false);
  assert.equal(retryMarketRead(2, new QueryTransientError()), false);
});

test("simultaneous automatic and manual market reads share one in-flight query", async () => {
  const client = new QueryClient();
  let resolve: (value: number) => void = () => {};
  let calls = 0;
  const options = { queryKey: ["home", "market"], queryFn: () => { calls += 1; return new Promise<number>(done => { resolve = done; }); }, staleTime: 0 };
  const auto = client.fetchQuery(options);
  const manual = client.fetchQuery(options);
  assert.equal(calls, 1);
  resolve(7);
  assert.deepEqual(await Promise.all([auto, manual]), [7, 7]);
  client.clear();
});

// Fails if an older edge copy steps a sale row back (cancelled to funded at the liquidity deadline, or open figures
// down), if an unknown lifecycle is ignored instead of read, or if an unchanged answer gets a new identity.
test("a sale row keeps the furthest it has been seen, and an unchanged answer keeps its identity", () => {
  const row = (lifecycle: string, raised: string, participants: number) => ({ coins: [{
    presale_id: "s", lifecycle, sale: { start_ms: 0, end_ms: 1, raise_target: "10", raised, participants },
  } as HomeCoin] });
  const seen = (old: unknown, next: ReturnType<typeof row>) => keepSaleProgress(old, next).coins[0];
  assert.equal(seen(row("cancelled", "8", 3), row("funded", "8", 3))?.lifecycle, "cancelled", "cancelled ranks above funded");
  assert.equal(seen(row("funded", "8", 3), row("cancelled", "8", 3))?.lifecycle, "cancelled");
  assert.equal(seen(row("migrated", "8", 3), row("open", "8", 3))?.lifecycle, "migrated");
  assert.deepEqual(seen(row("open", "5", 4), row("open", "3", 6))?.sale, { start_ms: 0, end_ms: 1, raise_target: "10", raised: "5", participants: 6 });
  assert.equal(seen(row("open", "5", 4), row("settling", "5", 4))?.lifecycle, "settling", "an unknown lifecycle is read");
  assert.equal(seen(row("settling", "5", 4), row("open", "6", 4))?.lifecycle, "open", "and does not pin the row");
  assert.equal(seen(row("funded", "8", 3), row("funded", "6", 2))?.sale?.raised, "6", "after the sale, figures stand as read");
  const old = row("open", "5", 4);
  assert.equal(replaceEqualDeep(old, keepSaleProgress(old, row("open", "5", 4))), old, "nothing changed: the old object");
  assert.notEqual(replaceEqualDeep(old, keepSaleProgress(old, row("open", "6", 4))), old);
});
