import assert from "node:assert/strict";
import test from "node:test";

import { QueryClient } from "@tanstack/react-query";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { readPlan } = await import("./use-portfolio.tsx");

const SALE = `0x${"a".repeat(64)}`;
const TYPE = `0x${"b".repeat(64)}::lily::LILY`;
const held = { coin_type: TYPE, symbol: "LILY", presale_id: SALE } as PortfolioCoin;
const as_of = { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 };
const totals = {
  scope: "pool", window: "24h", from_ms: 0, to_ms: 1, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0,
  bought: [], sold: [], committed: [], latest_ms: null,
};
const row = {
  presale_id: SALE, coin_type: TYPE, symbol: "LILY", name: "Lily", icon_url: null, decimals: 9, lifecycle: "migrated", venue: "bluefin", tradable: true,
  opened_ms: null, launched_ms: null, launch_id: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null,
  price_usd: null, price_as_of_ms: null, change_24h_bps: null, holders: null, holders_as_of_ms: null, fdv_usd: null, spark: [],
  activity: { ...totals, preview: [] }, discussion: { posts: 0 }, rank: { score: 0, why: "No activity" }, top_holders: { holders: [], share_bps: null },
};

test("a held presale coin that no list on Home shows sells in its pool, and one without a market says why", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  let coins: object[] = [row];
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    asked.push(new URL(url, "https://blast.test").searchParams.getAll("presale").join());
    return Response.json({ coins, missing: [], window: "24h", clock_ms: 1, as_of });
  });
  const plan = () => readPlan(client, null, held);

  assert.deepEqual(await plan(), { route: "swap" });
  coins = [{ ...row, tradable: false }];
  assert.deepEqual(await plan(), { route: "none", why: "LILY is moving to its pool. Try again soon." });
  coins = [{ ...row, lifecycle: "open", tradable: false }];
  assert.deepEqual(await plan(), { route: "none", why: "LILY is still a presale, with no pool yet." });
  coins = [{ ...row, lifecycle: "cancelled", tradable: false }];
  assert.deepEqual(await plan(), { route: "none", why: "The LILY presale was cancelled." });
  coins = [];
  await assert.rejects(plan(), /could not be read/);
  assert.deepEqual(asked, Array(5).fill(SALE), "by its sale, as its own page asks, and anew each time");
});
