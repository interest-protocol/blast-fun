import assert from "node:assert/strict";
import test from "node:test";

import { ownDayBps } from "./live-market.ts";

const NOW = 1_764_800_000_000;
const activity = (buyers: number, sellers: number) => ({
  window: "24h", scope: "pool", from_ms: NOW - 86_400_000, to_ms: NOW, bought: [], sold: [], committed: [], events: buyers + sellers, buyers, sellers, preview: [],
}) as unknown as NonNullable<Parameters<typeof ownDayBps>[0]["activity"]>;

test("a coin nobody traded in a day has no move of its own, whatever SUI did", () => {
  assert.equal(ownDayBps({ change_24h_bps: -250, venue: "blast_curve", activity: activity(0, 0) }), null);
});

test("a traded coin keeps its move", () => {
  assert.equal(ownDayBps({ change_24h_bps: -250, venue: "blast_curve", activity: activity(2, 1) }), -250);
});

test("a read without trade evidence keeps its move", () => {
  assert.equal(ownDayBps({ change_24h_bps: 180 }), 180);
  assert.equal(ownDayBps({ change_24h_bps: null }), null);
});
