import assert from "node:assert/strict";
import test from "node:test";
import type { HomeChartTrade } from "@blast/core/modules/social/contracts/coin-market.ts";
import { includeOwnTrades } from "./own-chart-trades.ts";
import type { PersonTrade } from "./people-bubbles.ts";

const ME = `0x${"f".repeat(64)}`, OTHER_OWN = `0x${"e".repeat(64)}`, B = `0x${"b".repeat(64)}`;
const at = (address: string): HomeChartTrade["actor"] => ({ type: "address", address, short: address.slice(0, 6) });
const entry = (entry_id: string, actor: HomeChartTrade["actor"], usd: string | null = "12.50"): HomeChartTrade => ({
  entry_id, digest: "digest", timestamp_ms: 1_000, side: "buy", coin_atoms: "5000", quote_atoms: "2500", usd, actor,
});

test("the account's earlier trades join the tape under the wallet that made them, and the tape keeps its own rows", () => {
  const live: PersonTrade = { id: "124:1:0:0", address: B, timestampMs: 2_000, side: "sell", usd: 3, labels: ["whale"] };
  const merged = includeOwnTrades([live], [
    entry("a:123:1:0:0", at(OTHER_OWN)),
    entry("a:124:1:0:0", at(OTHER_OWN)),
    entry("a:125:1:0:0", { type: "account", callsign: "kai", display_name: null, avatar_url: null, x_handle: null, path: "/@kai", verified: false }, null),
  ], ME);
  assert.deepEqual(merged, [
    live,
    { address: OTHER_OWN, id: "123:1:0:0", timestampMs: 1_000, side: "buy", labels: [], usd: 12.5, quote: 2500n, meme: 5000n },
    { address: ME, id: "125:1:0:0", timestampMs: 1_000, side: "buy", labels: [], usd: null, quote: 2500n, meme: 5000n },
  ]);
});

test("with no own wallet or no earlier trades the tape is returned as it is", () => {
  const tape: PersonTrade[] = [];
  assert.equal(includeOwnTrades(tape, [entry("a:1:1:0:0", at(ME))], null), tape);
  assert.equal(includeOwnTrades(tape, [], ME), tape);
});
