import assert from "node:assert/strict";
import { test } from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeActivityStreamEvent } from "@blast/core/modules/social/contracts/home.ts";

import { boardTrades, followedTrades, landTrade, liveTradeId, LIVE_KEPT, mergeTrades, readTrades, sideTrade, type LiveTrade } from "./live-trades-model.ts";

const NOW = 1_800_000_000_000;
const TYPE = `0x${"a".repeat(64)}::moon::MOON`;
const WALLET = `0x${"7".repeat(64)}`;
const coin = { coin_type: TYPE, presale_id: null, symbol: "MOON", name: "Moon", icon_url: null };
const nobody = { people: new Map(), trades: new Map(), naming: false };
const shows = () => false;

const event = (over: Partial<HomeActivityStreamEvent> = {}) => ({
  activity_id: "100:4:0:0", entry_id: "a:100:4:0:0", kind: "trade_buy", occurred_at_ms: NOW - 60_000, digest: null,
  quote: { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "10000000000", usd: "30.00" },
  tokens: "1000000000000", refund: null, has_why: false,
  actor: { type: "address", address: WALLET, short: "0x7777…7777" },
  coin: { ...coin, chain: "sui", network: "mainnet", lifecycle: "live", decimals: 9 },
  ...over,
}) as HomeActivityStreamEvent;

const landed = (over: Partial<LiveTrade> = {}): LiveTrade => ({
  id: liveTradeId("100:4:0:0", TYPE, "buy"), side: "buy", atMs: NOW, usd: 30, native: null, coin, capUsd: 27_600, wallet: WALLET, ...over,
});

const quiet = (type: string, atMs: number) => ({
  ...coin, coin_type: type, quote: { type: "0x2::sui::SUI" }, last_trade: { side: "sell", usd: "8.00", at_ms: atMs },
}) as unknown as AppHomeCoin;

test("a transaction that filled in parts is one trade, at the market cap it traded at", () => {
  const trades = readTrades([event({ activity_id: "100:4:1:0" }), event(), event({ activity_id: "100:5:0:0", kind: "trade_sell" })], () => 2_000_000);
  assert.deepEqual(trades.map(({ side, usd, capUsd }) => [side, usd, capUsd]), [["buy", 60, 60_000], ["sell", 30, 60_000]]);
  assert.equal(readTrades([event()], () => null)[0]!.capUsd, null, "no supply, no market cap");
});

test("a presale claim and a coin Home does not list are left out", () => {
  assert.deepEqual(readTrades([event({ kind: "presale_claim" as never })], () => null), []);
});

test("the server's row replaces the same trade that landed, and keeps the market cap seen live", () => {
  const read = readTrades([event({ activity_id: "100:4:1:0", actor: { type: "account", callsign: "mooncat", avatar_url: null } as never })], () => null);
  const trades = mergeTrades(read, [landed()], []);
  assert.equal(trades.length, 1);
  assert.deepEqual([trades[0]!.account?.callsign, trades[0]!.wallet, trades[0]!.capUsd], ["mooncat", WALLET, 27_600]);
});

test("a quiet coin's last trade is listed until a newer one of that coin is known", () => {
  const other = `0x${"b".repeat(64)}::halo::HALO`;
  const board = boardTrades([quiet(TYPE, NOW - 5_000_000), quiet(other, NOW - 9_000_000)]);
  assert.deepEqual(mergeTrades([], [landed()], board).map(({ atMs }) => atMs), [NOW, NOW - 9_000_000]);
  assert.equal(sideTrade(board[1]!, nobody, NOW, shows).who, null);
});

test("a later report of a landed trade adds only its trader, and the list keeps the newest", () => {
  const first = landTrade([], landed({ wallet: undefined }));
  const named = landTrade(first, landed({ atMs: NOW + 900 }));
  assert.deepEqual([named.length, named[0]!.wallet, named[0]!.atMs], [1, WALLET, NOW]);
  assert.equal(landTrade(named, landed()), named, "the same report changes nothing");
  let many: readonly LiveTrade[] = [];
  for (let i = 0; i <= LIVE_KEPT; i++) many = landTrade(many, landed({ id: String(i) }));
  assert.deepEqual([many.length, many[0]!.id], [LIVE_KEPT, String(LIVE_KEPT)]);
});

test("Following keeps trades by the people you follow, and of the coins you follow", () => {
  const person = { callsign: "rho", avatar: null, tone: "blue" as never };
  const trades = [landed({ id: "wallet" }), landed({ id: "account", wallet: undefined, account: person }), landed({ id: "stranger", wallet: `0x${"9".repeat(64)}` })];
  const people = new Map([[WALLET, person]]);
  assert.deepEqual(followedTrades(trades, { people, coins: new Set() }).map(({ id }) => id), ["wallet", "account"]);
  assert.equal(followedTrades(trades, { people: new Map(), coins: new Set([TYPE]) }).length, 3);
});

test("a row says who, what and at which market cap, and hides the amount of the viewer's own trade", () => {
  const row = sideTrade(landed({ atMs: NOW - 120_000 }), nobody, NOW, shows);
  assert.equal(row.label, `${row.who!.name} bought $30 of MOON at $27.6K market cap, 2m ago`);
  assert.equal(sideTrade(landed(), nobody, NOW, (who) => who === WALLET).amount, null);
  assert.equal(sideTrade(landed({ usd: null, native: "10 SUI" }), nobody, NOW, shows).amount, "10 SUI", "no dollar price: what was paid");
});
