import assert from "node:assert/strict";
import test from "node:test";
import { hydrate, QueryClient } from "@tanstack/react-query";
import { queryKeys } from "#web/lib/query/keys.ts";
import { homeSeedState, prepareSeedPages } from "./home-seeds.ts";
import { BUY_SNAPSHOT_MS, latestBuys, readRecentBuys, snapshotBuyer } from "./recent-buys.ts";

const now = 1_800_000_000_000;
const address = "0x" + "1".repeat(64);
const purchase = {
  activity_id: "99:0:0:0", entry_id: "a:99:0:0:0", kind: "trade_buy", occurred_at_ms: now - 2 * 86_400_000,
  digest: null, tokens: "1000", refund: null, has_why: false,
  actor: { type: "address", address, short: "0x1111…1111" },
  quote: { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "1500000000", usd: null, usd_complete: false },
  coin: { chain: "sui", network: "mainnet", coin_type: "0x123::moon::MOON", symbol: "MOON", name: "Moon", lifecycle: "migrated", presale_id: null, decimals: 9, icon_url: null },
};

test("a quiet market hydrates older buys on first paint without a fresh trade", () => {
  const page = readRecentBuys({ clock_ms: now, events: [{ ...purchase, kind: "trade_sell" }, purchase] });
  assert.equal(page.buys.length, 1);
  assert.equal(page.buys[0].atMs, purchase.occurred_at_ms);
  assert.equal(page.buys[0].amount, 1.5);
  const client = new QueryClient();
  const seeds = homeSeedState({ recentBuys: page, posts: null, trending: null }, now);
  assert.ok(seeds);
  hydrate(client, seeds);
  assert.deepEqual(client.getQueryData(queryKeys.home.recentBuys), page);
  client.clear();
});

test("a late snapshot fills gaps behind live buys without repeating buys or showing the viewer", () => {
  const { buys } = readRecentBuys({ clock_ms: now, events: [purchase] });
  const corrected = { ...buys[0], id: "99:0:1:0" };
  const later = { ...corrected, position: "100:1:0:0", id: "100:1:0:0", atMs: now, actor: null };
  assert.deepEqual(latestBuys([corrected, later], buys, new Set()).map(row => row.id), [later.id, corrected.id]);
  assert.deepEqual(latestBuys([later], buys, new Set([address])), [later]);
  assert.deepEqual(latestBuys([], [{ ...corrected, callsign: "alice" }], new Set(), "alice"), []);
});

test("a quiet tab stops showing the public name without waiting for another response", () => {
  const actor = { type: "account", callsign: "alice", display_name: null, x_handle: null, avatar_url: null, verified: false, path: "/@alice" };
  const page = readRecentBuys({ clock_ms: now, events: [{ ...purchase, actor }] });
  assert.equal(snapshotBuyer(page.buys[0], now), "alice");
  assert.equal(snapshotBuyer(page.buys[0], now + BUY_SNAPSHOT_MS), undefined);
});

test("a later document only replaces Recent buys from an equal or newer source", () => {
  const client = new QueryClient();
  const key = queryKeys.home.recentBuys;
  const page = (clock_ms: number) => readRecentBuys({ clock_ms, events: [purchase] });
  client.setQueryData(key, page(now), { updatedAt: now });
  for (const delta of [-1000, 1000]) {
    const rendered = now + 2000;
    const state = homeSeedState({ recentBuys: page(now + delta), posts: null, trending: null }, rendered);
    assert.ok(state);
    prepareSeedPages(client, state, rendered, rendered);
    assert.deepEqual(client.getQueryData(key), page(now + Math.max(0, delta)));
  }
  client.clear();
});
