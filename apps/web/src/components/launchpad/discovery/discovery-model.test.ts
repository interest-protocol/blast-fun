import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { coinNameMatches } from "@blast/core/modules/social/coins/coin-catalog.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { provenanceFixture } from "../../../../../../packages/server/test/fixtures/modules/launchpad-contract/fixtures.ts";
import type { DiscoveryPageData, DiscoveryResponse, DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import {
  afterFirstPage,
  afterNextPage,
  compactQuoteAmount,
  discoveryPageUrl,
  railDisplayState,
  formatQuoteAmount,
  formatUtc,
  orderFact,
  quoteSymbol,
} from "./discovery-model.ts";

import { createQuotes } from "@blast/core/web/contracts/create.ts";
import { typeSymbol } from "../coin/coin-view.ts";
import { coinDisplay } from "../../social/coins/coin-display.ts";

test("only the listed coin wears its own ticker in discovery, charts and rewards, never a copy of its type", () => {
  const type = listedType("suiTETHER");
  const copy = "0x9::tethered::TETHERED";
  assert.equal(coinNameMatches("0x9::solo::SOLO", "Just One Coin", "justonecoin"), false);
  for (const display of [quoteSymbol, typeSymbol]) {
    for (const quote of createQuotes()) {
      assert.equal(display(quote.quote_type), quote.symbol === "TEST_SUI" ? "TSUI" : quote.symbol);
    }
    assert.equal(display(type), "suiTETHER");
    assert.equal(display(copy), "TETHERED");
  }
  const renamed = listedType("SOLO");
  assert.deepEqual(coinDisplay(renamed, "JUST1", "JustOneCoin"), { symbol: "SOLO", name: "Just One Coin" });
  assert.deepEqual(coinDisplay("0x9::solo::SOLO", "SOLO", "Other"), { symbol: "SOLO", name: "Other" });
  assert.deepEqual(coinDisplay(renamed, "OTHER", "Other", "testnet"), { symbol: "OTHER", name: "Other" });
});

const id = (byte: string) => `0x${byte.repeat(32)}`;

function row(byte: string, overrides: Partial<DiscoveryRow> = {}): DiscoveryRow {
  return {
    launchId: id(byte),
    coinType: `0x${byte.repeat(31)}ff::meme::MEME`,
    quoteType: "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI",
    lifecycle: "live",
    name: "Froggy",
    symbol: "FROG",
    iconUrl: null,
    createdAtMs: 1_790_231_561_218,
    graduatedAtMs: null,
    quoteRemaining: "5000000000",
    quoteDecimals: 9,
    progressBps: 8333,
    partner: null,
    ...overrides,
  };
}

function available(rows: DiscoveryRow[], nextCursor: string | null = null, provenance = provenanceFixture()): DiscoveryResponse {
  return { view: "new", section: { state: "available", data: { rows, nextCursor }, provenance } };
}

const down: DiscoveryResponse = { view: "new", section: { state: "unavailable", reason: "not_ready", retryAfterSeconds: 5 } };

test("a first page becomes the view's facts with readable provenance", () => {
  const state = afterFirstPage({ status: "loading" }, available([row("01")], "next-1"));
  assert.equal(state.status, "ready");
  if (state.status !== "ready") return;
  assert.deepEqual(state.value, { rows: [row("01")], nextCursor: "next-1" });
  assert.deepEqual(state.provenance, {
    network: "mainnet",
    deployment: "5d2f2a4be1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c",
    checkpoint: "326274009",
    observedAt: "2026-09-24T07:31:01.630Z",
    lagMs: 412,
  });
});

test("an outage before any facts is Unavailable with a readable reason; after facts it keeps them as Stale", () => {
  assert.deepEqual(afterFirstPage({ status: "loading" }, down), { status: "unavailable", reason: "the indexer is starting" });
  assert.deepEqual(afterFirstPage({ status: "loading" }, null), { status: "unavailable", reason: "the request did not complete" });
  const shown = afterFirstPage({ status: "loading" }, available([row("01")]));
  const refreshed = afterFirstPage(shown, down);
  assert.equal(refreshed.status, "stale");
  if (refreshed.status !== "stale" || shown.status !== "ready") return;
  assert.deepEqual(refreshed.value, shown.value);
  assert.deepEqual(refreshed.provenance, shown.provenance);
  assert.equal(refreshed.reason, "Refresh failed: the indexer is starting");
});

test("a lagging page is Stale with the indexer's own lag", () => {
  const lagging = provenanceFixture({ lagMs: 45_000, reason: "lagging" });
  const state = afterFirstPage({ status: "loading" }, {
    view: "new",
    section: { state: "stale", data: { rows: [row("01")], nextCursor: null }, provenance: lagging, reason: "lagging" },
  });
  assert.equal(state.status, "stale");
  if (state.status !== "stale") return;
  assert.equal(state.reason, "The indexer is behind the chain");
  assert.equal(state.provenance.lagMs, 45_000);
});

test("an empty current view is Empty, not a list of zero rows", () => {
  const state = afterFirstPage({ status: "loading" }, { view: "new", section: { state: "empty", provenance: provenanceFixture() } });
  assert.equal(state.status, "empty");
});

test("the next page appends after the last row, never repeating a launch already listed", () => {
  const first = afterFirstPage({ status: "loading" }, available([row("01"), row("02")], "next-1"));
  const second = afterNextPage(first, available([row("02"), row("03")], "next-2"));
  assert.equal(second.status, "ready");
  if (second.status !== "ready") return;
  assert.deepEqual(second.value.rows.map((item) => item.launchId), [id("01"), id("02"), id("03")]);
  assert.equal(second.value.nextCursor, "next-2");
  const last = afterNextPage(second, { view: "new", section: { state: "empty", provenance: provenanceFixture() } });
  assert.equal(last.status, "ready");
  if (last.status !== "ready") return;
  assert.equal(last.value.rows.length, 3);
  assert.equal(last.value.nextCursor, null);
});

test("a failed next page keeps the listed rows Stale and the cursor to retry", () => {
  const first = afterFirstPage({ status: "loading" }, available([row("01")], "next-1"));
  const failed = afterNextPage(first, down);
  assert.equal(failed.status, "stale");
  if (failed.status !== "stale") return;
  assert.deepEqual(failed.value, { rows: [row("01")], nextCursor: "next-1" } satisfies DiscoveryPageData);
  assert.equal(failed.reason, "More launches could not be loaded: the indexer is starting");
});

test("amounts are exact decimals of atomic units; unknown decimals never guess a scale", () => {
  assert.equal(formatQuoteAmount("25111417257", 9), "25.111417257");
  assert.equal(formatQuoteAmount("1234500000000", 9), "1,234.5");
  assert.equal(formatQuoteAmount("0", 9), "0");
  assert.equal(formatQuoteAmount("7", 9), "0.000000007");
  assert.equal(formatQuoteAmount("25111417257", null), "—");
  assert.equal(formatUtc(1_790_235_061_218), "2026-09-24 07:31:01 UTC");
});

test("each row states the fact its view orders by", () => {
  const live = row("01", { createdAtMs: 1_790_235_061_218 });
  assert.equal(orderFact("new", live), "Created 2026-09-24 07:31:01 UTC");
  assert.equal(orderFact("near_graduation", live), "5 SUI to graduate · 83.33%");
  assert.equal(orderFact("near_graduation", row("02", { quoteRemaining: null, progressBps: null })), "Progress unavailable");
  assert.equal(orderFact("graduated", row("03", { lifecycle: "migrated", graduatedAtMs: 1_790_235_061_218 })), "Graduated 2026-09-24 07:31:01 UTC");
});

test("the rail reads ten launches a page and follows the served cursor", () => {
  assert.equal(discoveryPageUrl("near_graduation", null), "/api/launchpad/discovery?catalog=bonding&sort=progress&q=&limit=10");
  assert.equal(discoveryPageUrl("near_graduation", "eyJ2Ijox"), "/api/launchpad/discovery?catalog=bonding&sort=progress&q=&limit=10&cursor=eyJ2Ijox");
  assert.equal(discoveryPageUrl("new", "eyJ2Ijox"), "/api/launchpad/discovery?view=new&limit=10&cursor=eyJ2Ijox");
});

test("loaded rows turn Stale once they are more than a minute old, without losing them", () => {
  const shown = afterFirstPage({ status: "loading" }, available([row("01")]));
  const observed = Date.parse("2026-09-24T07:31:01.630Z");
  assert.equal(railDisplayState(shown, observed + 60_000).status, "ready");
  const aged = railDisplayState(shown, observed + 61_000);
  assert.equal(aged.status, "stale");
  if (aged.status !== "stale" || shown.status !== "ready") return;
  assert.deepEqual(aged.value, shown.value);
  assert.equal(aged.reason, "Not refreshed for more than 1 min");
  // Before the browser clock runs (the server render), nothing is aged.
  assert.equal(railDisplayState(shown, 0).status, "ready");
});

// Fails if a floored quote amount reads a raise as a figure it has not reached at any size, if a small amount loses
// its significant digits, or if the default rounding changes.
test("a compact quote amount rounds to nearest by default and down on request, at every size", () => {
  const both = (atomic: string, decimals: number | null, quoteType?: string) =>
    [compactQuoteAmount(atomic, decimals, quoteType), compactQuoteAmount(atomic, decimals, quoteType, "floor")];
  assert.deepEqual(both("1999999999999999", 6), ["2B", "1.99B"], "billions");
  assert.deepEqual(both("999999999999999", 6), ["1B", "999.99M"], "millions, carrying into a billion only half up");
  assert.deepEqual(both("19999990000", 6), ["20,000", "19,999"], "whole from 10,000");
  assert.deepEqual(both("999999000", 6), ["1,000", "999.99"], "two places from 1");
  assert.deepEqual(both("999999", 6), ["1", "0.999"], "below 1: three significant digits");
  assert.deepEqual(both("9996", 9), ["0.00001", "0.00000999"], "a sliver keeps its first digits");
  assert.deepEqual(both("2565136", 9), ["0.00257", "0.00256"]);
  assert.deepEqual(both("0", 9), ["0", "0"], "nothing");
  assert.deepEqual(both("5", null), ["—", "—"], "unknown scale");
  assert.deepEqual(both("2500000000", null, "0x2::sui::SUI"), ["2.5", "2.5"], "scale from the quote registry");
});
