import assert from "node:assert/strict";
import test from "node:test";
import type { HomeChartTrade } from "@blast/core/modules/social/contracts/coin-market.ts";
import { includeOwnTrades, keepOwnTrades, nameOwnTrades } from "./own-chart-trades.ts";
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
  ], [], ME);
  assert.deepEqual(merged, [
    live,
    { address: OTHER_OWN, id: "123:1:0:0", timestampMs: 1_000, side: "buy", labels: [], usd: 12.5, quote: 2500n, meme: 5000n },
    { address: ME, id: "125:1:0:0", timestampMs: 1_000, side: "buy", labels: [], usd: null, quote: 2500n, meme: 5000n },
  ]);
});

test("with no own wallet or no earlier trades the tape is returned as it is", () => {
  const tape: PersonTrade[] = [];
  assert.equal(includeOwnTrades(tape, [entry("a:1:1:0:0", at(ME))], [], null), tape);
  assert.equal(includeOwnTrades(tape, [], [], ME), tape);
});

test("on a feed that names its traders every own trade goes under the viewer's name, and other traders keep theirs", () => {
  const trade = { timestampMs: 1, side: "buy", usd: 1, labels: [], quote: 5n } as const;
  const profile = { callsign: "kai", avatarUrl: "new.png" };
  const named = nameOwnTrades([{ ...trade, id: "1", address: ME }, { ...trade, id: "2", address: null, profile: { callsign: "kai", avatarUrl: null } }, { ...trade, id: "3", address: B }],
    new Set([ME]), profile);
  assert.deepEqual(named.map(({ address, profile: name, quote }) => [address, name, quote]), [[null, profile, null], [null, profile, null], [B, undefined, 5n]]);
});

test("the viewer's fill stays once newer trades push it off the tape, and counts once when the history also has it", () => {
  const fill: PersonTrade = { id: "200:1:0:0", address: ME, timestampMs: 3_000, side: "buy", usd: 1, labels: [] };
  const history = [entry("a:123:1:0:0", at(ME)), entry("a:200:1:0:0", at(ME))];
  const kept = keepOwnTrades([], [fill]);
  assert.deepEqual(includeOwnTrades([], history, kept, ME).map(trade => trade.id), ["200:1:0:0", "123:1:0:0"]);
  assert.equal(keepOwnTrades(kept, [fill]), kept, "a repeated trade changes nothing");
});
