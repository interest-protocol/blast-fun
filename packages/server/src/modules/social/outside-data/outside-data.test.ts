import assert from "node:assert/strict";
import test from "node:test";

import type { AppPerpMarket } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { ListedRow } from "../app-trending/listed.ts";
import type { XFact } from "../home/x-followers.ts";
import { createOutsideData, type OutsideDataDependencies } from "./outside-data.ts";

const NOW = 1_798_415_040_000;
const SECOND = 1_000;
const sui = (price: string) => [{ kind: "large_coin", coin_type: "0x2::sui::SUI", price_usd: price } as ListedRow];
const perp = { market_id: "aftermath:0x1", volume_24h_usd: "5000.00" } as AppPerpMarket;
const away = async () => { throw new Error("away"); };

function world(change: Partial<OutsideDataDependencies> = {}) {
  let ms = NOW;
  let price = 1;
  let reads = 0;
  const data = createOutsideData({
    largeCoins: async () => { reads += 1; return { value: sui(String(price)), readAtMs: ms }; },
    perps: () => ({ list: async () => { reads += 1; return { markets: [perp], missing: ["parchment"], readAtMs: ms }; }, lines: async () => { reads += 1; return { from_ms: 0, step_ms: 1, lines: [] }; } }),
    xIds: async () => ["1"], followers: { warm: async () => ({ unread: 0, stale: 0 }), facts: () => new Map() }, now: () => ms, ...change,
  });
  return { data, reads: () => reads, later: (by: number) => { ms += by; price += 1; } };
}

test("a copy stays as it is while newer reads arrive, and taking one reads nothing", async () => {
  const { data, reads, later } = world();
  const before = data.copy([]);
  assert.deepEqual([before.large.state, before.perps.state, reads()], ["unread", "unread", 0]);
  await data.keepReady();
  const pinned = data.copy([]);
  assert.deepEqual(pinned.large, { state: "ready", id: `large_coins:${NOW}:1`, readAtMs: NOW, madeAtMs: NOW, value: sui("1") });
  assert.deepEqual(pinned.perps.value, { markets: [perp], missing: ["parchment"] });
  later(5 * SECOND);
  await data.keepReady();
  assert.deepEqual([pinned.large.value, data.copy([]).large.value, data.copy([]).large.id], [sui("1"), sui("2"), `large_coins:${NOW + 5 * SECOND}:2`]);
  assert.equal(reads(), 6);
});

test("a source that fails keeps its last answer only as long as a page would, and never holds up the others", async () => {
  let isAway = false;
  const { data, later } = world({ largeCoins: async () => { if (isAway) throw new Error("away"); return { value: sui("1"), readAtMs: NOW }; } });
  await data.keepReady();
  isAway = true;
  later(60 * SECOND);
  await data.keepReady();
  assert.deepEqual([data.copy([]).large.state, data.copy([]).perps.state], ["ready", "ready"]);
  later(1);
  assert.equal(data.copy([]).large.state, "failed");
  later(11 * SECOND);
  assert.equal(data.copy([]).perps.state, "failed", "nobody read the perps since");
});

test("one venue's new prices are taken while the other one's are as old as before, and count as that old", async () => {
  let volume = "1.00";
  const { data, later } = world({ perps: () => ({ list: async () => ({ markets: [{ ...perp, volume_24h_usd: volume }], missing: [], readAtMs: NOW }), lines: away }) });
  await data.keepReady();
  const first = data.copy([]).perps;
  later(5 * SECOND);
  volume = "2.00";
  await data.keepReady();
  const { id, readAtMs, madeAtMs, value } = data.copy([]).perps;
  assert.deepEqual([value?.markets[0]!.volume_24h_usd, readAtMs, madeAtMs], ["2.00", NOW, NOW + 5 * SECOND]);
  assert.notEqual(id, first.id);
});

test("perps that are off are never asked, and no market at all is a failure", async () => {
  const off = world({ perps: () => null });
  await off.data.keepReady();
  assert.deepEqual([off.data.copy([]).perps.state, off.reads()], ["off", 1]);
  const { data } = world({ perps: () => ({ list: async () => ({ markets: [], missing: ["aftermath", "parchment"], readAtMs: null }), lines: away }) });
  await data.keepReady();
  assert.deepEqual([data.copy([]).perps.state, data.copy([]).large.state], ["failed", "ready"]);
});

test("the X pass warms the accounts that Home can show, and stops when the server does", async () => {
  const warmed: string[][] = [];
  const fact: XFact = { state: "known", failed: false, followers: 5, handle: "maya", readAtMs: NOW };
  const followers = { warm: async (ids: readonly string[]) => { warmed.push([...ids]); return { unread: 1, stale: 0 }; }, facts: (ids: readonly string[]) => new Map(ids.map((id) => [id, fact])) };
  const { data } = world({ followers, xIds: async () => ["7", "8"] });
  await data.keepFollowersReady();
  await data.keepFollowersReady(AbortSignal.abort());
  assert.deepEqual(warmed, [["7", "8"]]);
  assert.equal(data.copy(["7"]).x.get("7"), fact);
  await world({ followers, xIds: away }).data.keepFollowersReady();
});
