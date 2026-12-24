import assert from "node:assert/strict";
import test from "node:test";
import { encodeHomeRankSnapshot, homeRankEvent, homeRankSnapshotSchema, type HomeRankSnapshot } from "./home-rank.ts";

const row: HomeRankSnapshot["rows"][number] = {
  key: "0x2::sui::SUI", coin_type: "0x2::sui::SUI", name: "Sui", symbol: "SUI", icon_url: null,
  lifecycle: "live", venue: "cetus", score: 1, volume_source: "dex_volume", volume_usd: "0.00",
  volume_complete: true, volume_below_cent: false, activity_events: 3, participants: 1,
  trade_scope: "cetus_bluefin", trades: 0, traders: 0,
};
const snapshot: HomeRankSnapshot = {
  kind: "home_discover_24h", revision: 1, clock_ms: 0, dex_clock_ms: null, market_checkpoint: 0, presale_checkpoint: 0, total: 1, rows: [row],
};

test("the bounded snapshot distinguishes physical trades, unavailable traders and activity", () => {
  assert.ok(homeRankSnapshotSchema.safeParse(snapshot).success);
  assert.ok(homeRankSnapshotSchema.safeParse({ ...snapshot, rows: [{ ...row, trades: 3, traders: null, trade_sides: { buys: 1, sells: 2 } }] }).success);
  for (const patch of [{ trade_scope: null }, { trades: 3, traders: 0 }, { trades: null, traders: 0 }, { volume_usd: null },
    { trade_sides: { buys: 1, sells: 0 } }, { trades: null, trade_scope: null, traders: null, trade_sides: { buys: 0, sells: 0 } }]) {
    assert.equal(homeRankSnapshotSchema.safeParse({ ...snapshot, rows: [{ ...row, ...patch }] }).success, false);
  }
  assert.equal(homeRankSnapshotSchema.safeParse({ ...snapshot, revision: Number.MAX_SAFE_INTEGER + 1 }).success, false);
  assert.equal(homeRankSnapshotSchema.safeParse({ ...snapshot, total: 2 }).success, false);
  assert.equal(homeRankSnapshotSchema.safeParse({ ...snapshot, total: 2, rows: [row, row] }).success, false);
});

test("exactly 16 KiB including UTF-8 SSE framing fits, one extra byte is refused", () => {
  const first = "錢";
  const named = (name: string) => ({ ...snapshot, rows: [{ ...row, name }] });
  const free = 16_384 - Buffer.byteLength(homeRankEvent(encodeHomeRankSnapshot(named(first))));
  const name = first + "a".repeat(free);
  assert.equal(Buffer.byteLength(homeRankEvent(encodeHomeRankSnapshot(named(name)))), 16_384);
  assert.throws(() => encodeHomeRankSnapshot(named(name + "a")), /16 KiB/);
});
