import assert from "node:assert/strict";
import test from "node:test";
import type { HomeCoinsByIds } from "@blast/core/modules/social/contracts/home.ts";
import { createReadCache } from "../read-cache.ts";
import { readMarketBatch, type MarketSnapshot } from "./market-batch.ts";

function fixture() {
  let now = 100_000;
  const calls: string[][] = [];
  const cache = createReadCache<MarketSnapshot>(10_000, 32, () => now);
  const load = async (ids: readonly string[]): Promise<HomeCoinsByIds> => {
    calls.push([...ids]);
    if (ids.includes("bad")) throw new Error("unavailable");
    return {
      coins: ids.filter(id => id !== "missing").map(id => ({
        coin_type: id, presale_id: null, symbol: id,
      } as HomeCoinsByIds["coins"][number])),
      missing: ids.filter(id => id === "missing"),
      pool_volumes: Object.fromEntries(ids.map(id => [id, []])),
      window: "24h", as_of: { checkpoint: now, timestamp_ms: now, lag_ms: 0 }, clock_ms: now,
    };
  };
  const read = (ids: string[], scope = "visible", at: (stamp: number) => void = () => {}) =>
    readMarketBatch(ids, "24h", scope, cache, load, at);
  return { calls, read, advance: (ms: number) => { now += ms; } };
}

test("overlapping viewers share flights and only missing keys reach the next batch", async () => {
  const { calls, read, advance } = fixture();
  const [, next] = await Promise.all([read(["a", "b"]), read(["b", "c", "missing"])]);
  assert.deepEqual(calls, [["a", "b"], ["c", "missing"]]);
  assert.deepEqual(next.coins.map(row => row.coin_type), ["b", "c"]);
  assert.deepEqual(next.missing, ["missing"]);
  assert.deepEqual(next.pool_volumes, { b: [], c: [] });
  advance(6_000);
  let oldest = Infinity;
  const mixed = await read(["d", "b"], "visible", at => { oldest = Math.min(oldest, at); });
  assert.equal(oldest, 100_000);
  assert.equal(mixed.clock_ms, oldest);
  assert.equal(mixed.row_clocks?.d?.as_of.checkpoint, 106_000);
  advance(4_000);
  await read(["b", "d", "missing"]);
  await read(["d"], "hidden");
  assert.deepEqual(calls.slice(2), [["d"], ["b", "missing"], ["d"]]);
});

test("failed loads never poison the next read", async () => {
  const { calls, read } = fixture();
  await read(["a"]);
  await assert.rejects(read(["fresh", "bad"]), /unavailable/);
  await read(["fresh", "a"]);
  assert.deepEqual(calls.at(-1), ["fresh"]);
});

test("a stalled watermark and advancing chain clock remain conservative in either order", async () => {
  const cache = createReadCache<MarketSnapshot>(10_000, 32);
  const load = async (ids: readonly string[]) => ({
    coins: [], missing: ids, window: "24h" as const, clock_ms: ids[0] === "a" ? 300 : 400,
    as_of: { checkpoint: ids[0] === "a" ? 10 : 9, timestamp_ms: 100, lag_ms: 0 },
  });
  const read = (ids: string[]) => readMarketBatch(ids, "24h", "visible", cache, load, () => {});
  await read(["a"]);
  await read(["b"]);
  for (const ids of [["a", "b"], ["b", "a"]]) {
    const page = await read(ids);
    assert.equal(page.clock_ms, 300);
    assert.equal(page.as_of.checkpoint, 9);
  }
});
