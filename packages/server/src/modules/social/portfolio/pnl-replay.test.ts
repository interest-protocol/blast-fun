import assert from "node:assert/strict";
import test from "node:test";

import { pnlReplaySchema } from "@blast/core/modules/social/contracts/pnl.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { CostBasisRow } from "./cost-basis.ts";
import { coinReplay, portfolioReplay, REPLAY_POINTS } from "./pnl-replay.ts";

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
