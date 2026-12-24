import assert from "node:assert/strict";
import test from "node:test";
import { encodeDiscoverShadow, readDiscoverShadow } from "./discover-shadow.ts";

test("shadow frames measure UTF-8 bytes and refuse oversized public snapshots", () => {
  const snapshot = {
    kind: "home_discover_24h" as const, revision: 1, clock_ms: 1, dex_clock_ms: null, market_checkpoint: 1, presale_checkpoint: 1, total: 1,
    rows: [{ key: "é", coin_type: `0x${"2".padStart(64, "0")}::sui::SUI`, symbol: "SUI", name: "Sui", icon_url: null, lifecycle: "migrated", venue: "cetus",
      score: 1, volume_source: "activity" as const, volume_below_cent: false, volume_usd: null, volume_complete: false,
      activity_events: 0, participants: 0, trade_scope: null, trades: null, traders: null }],
  };
  const wire = encodeDiscoverShadow(snapshot);
  assert.deepEqual(JSON.parse(wire), snapshot);
  assert.throws(() => encodeDiscoverShadow({ ...snapshot, rows: [{ ...snapshot.rows[0]!, key: "é".repeat(8200) }] }), /16 KiB/);
});

test("shadow refuses restricted visibility and invalid revisions before reading any source", async () => {
  const db = { read: () => assert.fail("unexpected database read") };
  const context = { nowMs: 0, terms: null, hiddenKinds: [] };
  await assert.rejects(readDiscoverShadow(db, { ...context, hiddenKinds: ["trade_buy", "trade_sell"] }, 1), /unrestricted public activity/);
  await assert.rejects(readDiscoverShadow(db, context, 0), /revision/);
});
