import assert from "node:assert/strict";
import test from "node:test";
import type { CoinLinks, HolderCluster } from "@blast/core/modules/launchpad-contract/links.ts";
import { largestCluster, linkedDetail, linkedFigure, linkedHeadline, linkedState, unlinkedLine } from "./linked-holders.ts";

const SUPPLY = 1_000_000n;
const cluster = (id: number, balance: bigint): HolderCluster => ({
  id, members: [`0x${id}a`, `0x${id}b`], balance, shareBps: (balance * 10_000n) / SUPPLY, grade: "strong",
  boughtMeme: balance, boughtQuote: 1n, soldMeme: 0n, soldBps: 0n,
});
const links = (clusters: HolderCluster[]): CoinLinks => ({
  coin: "0x9::c::C", liveSupply: SUPPLY, holders: Array.from({ length: 200 }, () => ({ address: "0x1", balance: 1n, shareBps: 0n, cluster: null, bundled: false, funder: null, service: null })),
  clusters, links: [], checkpoint: 1, timestampMs: 1,
  possibleShareBps: null, possibleWallets: null, serviceShareBps: null, mediumGroups: [], inflows: [], inflowsTruncated: false, coins: new Map(), history: null, balanceHistory: null,
  linkedShareBps: (clusters.reduce((sum, row) => sum + row.balance, 0n) * 10_000n) / SUPPLY,
});

test("the verdict leads with the largest group, not the sum of unrelated groups", () => {
  const three = links([cluster(0, 40_000n), cluster(1, 183_400n), cluster(2, 120_000n)]);
  assert.equal(largestCluster(three)?.id, 1);
  assert.equal(linkedFigure(three), "18.34%");
  assert.equal(linkedDetail(three), "largest of 3 groups");
  assert.equal(linkedHeadline(three), "Possibly one owner holds 18.34% of supply; 3 groups hold 34.34% in all");
  assert.equal(linkedState(three), "risk");
});

test("bands: under 5% clean, under 15% watch; three small groups summing past 15% stay clean", () => {
  assert.equal(linkedState(links([cluster(0, 49_999n), cluster(1, 49_999n), cluster(2, 49_999n), cluster(3, 49_999n)])), "ok");
  assert.equal(linkedState(links([cluster(0, 50_000n)])), "watch");
  assert.equal(linkedState(links([cluster(0, 150_000n)])), "risk");
});

test("no group says what was searched, never that nobody is linked", () => {
  const none = links([]);
  assert.equal(linkedFigure(none), "None found");
  assert.equal(linkedDetail(none), "top 200 holders");
  assert.equal(linkedHeadline(none), "No links found among the top 200 holders");
  assert.equal(linkedState(none), "ok");
});

test("the not-linked line sums balances, not floored shares, and is silent with no group", () => {
  // 199 loose holders of 1 atom each floor to 0 bps apiece; together they are 19 bps of supply.
  const one = links([cluster(0, 40_000n)]);
  assert.equal(unlinkedLine({ ...one, liveSupply: 100_000n, holders: one.holders.slice(0, 199) }), "199 top holders not linked hold 0.19%");
  assert.equal(unlinkedLine(links([])), null);
});
