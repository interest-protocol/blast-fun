import assert from "node:assert/strict";
import test from "node:test";

import { pnlReplaySchema } from "@blast/core/modules/social/contracts/pnl.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { CostBasisRow } from "./cost-basis.ts";
import { coinReplay, portfolioReplay, REPLAY_POINTS, REPLAY_TRADES } from "./pnl-replay.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const SALE = `0x${"a".repeat(64)}`;
const COIN = `${SALE}::coin::COIN`;
const assets = [{ presale_id: SALE, launch_id: null, coin_type: COIN, symbol: "COIN", icon_url: "https://i.blast.test/coin.png", decimals: 0 }];
const row = (kind: CostBasisRow["kind"], amount: string, usd: string, at: number): CostBasisRow => ({
  kind, asset_id: SALE, presale_id: SALE, actor: "wallet-a", coin_amount: amount, quote_amount: "1", quote_refund: null, usd_value: usd, timestamp_ms: String(at),
} as CostBasisRow);

/** Every cut prices the coin at $2, and the coin has 1,000 whole tokens in circulation. */
const db = { read: async (sql: string, params: unknown[]) => sql.includes("presale_coin_supply")
  ? { rows: [{ supply: "1000", escrowed: null, decimals: 0 }] }
  : { rows: (params[0] as string[]).map((coin, i) => ({ coin, cut: String((params[1] as number[])[i]), price: "2" })) } } as unknown as ReadableDatabase;

test("the portfolio replay draws in-range PnL from zero and keeps each dated trade", async () => {
  const rows = [row("trade_buy", "100", "100", NOW - 3 * DAY), row("trade_sell", "50", "150", NOW - DAY)];
  const replay = await portfolioReplay(db, { rows, truncated: false }, assets, NOW, "1w");
  assert.deepEqual(pnlReplaySchema.parse(replay), replay);
  assert.equal(replay.points.length, REPLAY_POINTS + 1);
  assert.equal(replay.points[0]!.value_usd, 0);
  // Bought 100 at $1, worth $2 now: +$100 realized and unrealized together.
  assert.equal(replay.points.at(-1)!.value_usd, 150);
  assert.deepEqual(replay.trades.map(t => [t.side, t.usd, t.symbol]), [["buy", 100, "COIN"], ["sell", 150, "COIN"]]);
});

test("someone who holds many coins gets fewer points, and every point counts every coin", async () => {
  let looked = 0;
  const counted = { read: async (sql: string, params: unknown[]) => { looked += (params[0] as string[]).length; return db.read(sql, params); } } as unknown as ReadableDatabase;
  const holding = (coins: number) => {
    const ids = Array.from({ length: coins }, (_, i) => `0x${i.toString(16).padStart(64, "0")}`);
    const many = ids.map(id => ({ ...assets[0]!, presale_id: id, coin_type: id + "::coin::COIN" }));
    const rows = ids.map(id => ({ ...row("trade_buy", "100", "100", NOW - 3 * DAY), asset_id: id, presale_id: id }));
    return portfolioReplay(counted, { rows, truncated: false }, many, NOW, "1w");
  };
  const replay = await holding(100);
  // Each coin was bought for $100 and is worth $200.
  assert.deepEqual([...new Set(replay.points.map(point => point.value_usd))], [0, 10_000]);
  assert.equal(replay.points.at(-1)!.at_ms, NOW);
  assert.ok(replay.points.length > 10 && looked <= 960, `${replay.points.length} points, ${looked} prices`);
  looked = 0;
  assert.deepEqual([(await holding(1000)).points, looked], [[], 0]);
});

test("a coin whose balance history is missing keeps its trades but moves no line", async () => {
  // It sold 100 rewards with the 100 it bought. Without receipts the ledger holds no reward, so its sale has no true gain.
  const rows = [row("trade_buy", "100", "100", NOW - 3 * DAY), row("trade_sell", "200", "150", NOW - DAY)];
  const replay = await portfolioReplay(db, { rows, truncated: false, uncoveredAssets: new Set([SALE]) }, assets, NOW, "1w");
  assert.ok(replay.points.every(point => point.value_usd === 0));
  assert.deepEqual(replay.trades.map(t => [t.side, t.usd]), [["buy", 100], ["sell", 150]]);
});

test("a closed coin replays its market cap from the first buy to the last sale", async () => {
  const rows = [row("trade_buy", "100", "100", NOW - 3 * DAY), row("trade_sell", "100", "180", NOW - DAY)];
  const replay = await coinReplay(db, { rows, truncated: false }, assets, NOW, COIN);
  assert.ok(replay);
  assert.deepEqual(pnlReplaySchema.parse(replay), replay);
  assert.deepEqual([replay.start_ms, replay.end_ms], [NOW - 3 * DAY, NOW - DAY]);
  assert.ok(replay.points.every(point => point.value_usd === 2000));
  assert.equal(await coinReplay(db, { rows, truncated: false }, assets, NOW, `0x${"b".repeat(64)}::coin::COIN`), null);
});

/** Sold out for $120, bought again for $50. The coin stands at $2. */
const reopened = [row("trade_buy", "100", "100", NOW - 6 * DAY), row("trade_sell", "100", "120", NOW - 5 * DAY), row("trade_buy", "50", "50", NOW - 3 * DAY)];
const ends = (replay: Awaited<ReturnType<typeof coinReplay>>) => ({
  span: [replay!.start_ms, replay!.end_ms], trades: replay!.trades.map(t => [t.side, t.usd]), made: replay!.points.at(-1)!.pnl_usd,
});

test("a coin sold out and bought again replays one position at a time, each with its own profit", async () => {
  const read = (trade: "all" | "open" | "closed") => coinReplay(db, { rows: reopened, truncated: false }, assets, NOW, COIN, trade);
  const open = await read("open");
  assert.deepEqual(pnlReplaySchema.parse(open), open);
  assert.deepEqual(ends(open), { span: [NOW - 3 * DAY, NOW], trades: [["buy", 50]], made: 50 });
  assert.deepEqual(ends(await read("closed")), { span: [NOW - 6 * DAY, NOW - 5 * DAY], trades: [["buy", 100], ["sell", 120]], made: 20 });
  const all = await read("all");
  assert.deepEqual(ends(all), { span: [NOW - 6 * DAY, NOW], trades: [["buy", 100], ["sell", 120], ["buy", 50]], made: 70 });
  assert.equal(all!.points.find(point => point.at_ms === NOW - 5 * DAY)!.pnl_usd, 20, "nothing was held between the two");
  assert.ok(all!.trades.every(trade => trade.icon_url === null), "the card has the coin's icon already");
  const neverSold = await coinReplay(db, { rows: reopened.slice(2), truncated: false }, assets, NOW, COIN, "closed");
  assert.equal(neverSold, null);
  // An open tab that names no trade gets what it got before.
  const before = await coinReplay(db, { rows: reopened, truncated: false }, assets, NOW, COIN);
  assert.ok(before!.points.every(point => !("pnl_usd" in point)));
});

test("a position that coins came back to starts on their return, at what they cost", async () => {
  const rows = [row("trade_buy", "100", "100", NOW - 6 * DAY), row("pnl_transfer_out", "100", "0", NOW - 5 * DAY), row("pnl_transfer_in", "100", "0", NOW - 2 * DAY)];
  const open = await coinReplay(db, { rows, truncated: false }, assets, NOW, COIN, "open");
  assert.deepEqual(ends(open), { span: [NOW - 2 * DAY, NOW], trades: [], made: 100 });
});

test("a coin that came only as holder rewards replays from the first of them", async () => {
  const reward = row("reward_paid", "100", "0", NOW - 3 * DAY);
  const read = (rows: CostBasisRow[], trade: "all" | "open") => coinReplay(db, { rows, truncated: false }, assets, NOW, COIN, trade);
  const held = { span: [NOW - 3 * DAY, NOW], trades: [], made: 200 };
  assert.deepEqual(ends(await read([reward], "all")), held);
  assert.deepEqual(ends(await read([reward], "open")), held);
  const sold = [reward, row("trade_sell", "100", "150", NOW - DAY)];
  assert.deepEqual(ends(await read(sold, "all")), { span: [NOW - 3 * DAY, NOW - DAY], trades: [["sell", 150]], made: 150 });
});

test("a coin without market prices has a point at each trade's own price and at the price now, and nothing between", async () => {
  const unpriced = { read: async (sql: string, params: unknown[]) => sql.includes("presale_coin_supply") ? db.read(sql, params) : { rows: [] } } as unknown as ReadableDatabase;
  const known = async (rows: CostBasisRow[], trade: "open" | "closed", price?: number) =>
    (await coinReplay(unpriced, { rows, truncated: false }, assets, NOW, COIN, trade, price))!.points
      .filter(point => point.value_usd !== null).map(point => [point.at_ms, point.value_usd, point.pnl_usd]);
  assert.deepEqual(await known(reopened, "closed"), [[NOW - 6 * DAY, 1000, 0], [NOW - 5 * DAY, 1200, 20]]);
  assert.deepEqual(await known(reopened, "open", 3), [[NOW - 3 * DAY, 1000, 0], [NOW, 3000, 100]]);
});

test("a point where the cost was not known has no result, instead of a part of it", async () => {
  const rows = [row("trade_buy", "100", "100", NOW - 6 * DAY), { ...row("trade_buy", "10", "10", NOW - 5 * DAY), usd_value: null }, row("trade_sell", "110", "220", NOW - 4 * DAY)];
  const replay = await coinReplay(db, { rows, truncated: false }, assets, NOW, COIN, "all");
  const at = (time: number) => replay!.points.find(point => point.at_ms === time)!.pnl_usd;
  assert.equal(at(NOW - 6 * DAY), 100);
  assert.equal(at(NOW - 5 * DAY), null);
  assert.deepEqual(ends(replay), { span: [NOW - 6 * DAY, NOW - 4 * DAY], trades: [["buy", 100], ["buy", null], ["sell", 220]], made: null });
  // The next position is whole again.
  const again = [...rows, row("trade_buy", "50", "50", NOW - 2 * DAY), row("trade_sell", "50", "70", NOW - DAY)];
  const made = async (trade: "all" | "closed") => ends(await coinReplay(db, { rows: again, truncated: false }, assets, NOW, COIN, trade)).made;
  assert.deepEqual([await made("closed"), await made("all")], [20, null]);
  // Without the wallet's balance history no sale of the coin has a known gain.
  const uncovered = await coinReplay(db, { rows: reopened, truncated: false, uncoveredAssets: new Set([SALE]) }, assets, NOW, COIN, "closed");
  assert.equal(ends(uncovered).made, null);
});

test("a position of many trades fits the contract and keeps its exact profit", async () => {
  const rows = Array.from({ length: 300 }, (_, i) => row("trade_buy", "1", "1", NOW - 3 * DAY + i * 1000));
  const replay = await coinReplay(db, { rows, truncated: false }, assets, NOW, COIN, "open");
  assert.deepEqual(pnlReplaySchema.parse(replay), replay);
  assert.equal(replay!.trades.length, REPLAY_TRADES);
  assert.equal(replay!.points.at(-1)!.pnl_usd, 300);
});
