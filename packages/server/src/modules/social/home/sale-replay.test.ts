import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { CostBasisKind } from "@blast/core/modules/social/portfolio/cost-book.ts";
import { parseSale } from "./smart-money.ts";
import { readSaleReplay, saleRound } from "./sale-replay.ts";

const COIN = `0x${"a".repeat(64)}::coin::COIN`;
const WALLET = `0x${"b".repeat(64)}`;
let next = 0;
const row = (kind: CostBasisKind, at: number, amount: string | null, usd: string | null, more = {}) => ({
  activity_id: `${++next}:0:0:0`, kind, timestamp_ms: String(at), asset_id: COIN, presale_id: null, actor: WALLET,
  quote_amount: "1", quote_refund: null, coin_amount: amount, usd_value: usd, ...more,
});
const marks = (rows: ReturnType<typeof row>[]) => saleRound(rows)?.map(t => [t.side, t.usd, t.amount]);

test("a sale's round starts at the first buy after the wallet last held none", () => {
  const earlier = [row("trade_buy", 1, "100", "10"), row("trade_sell", 2, "100", "30")];
  const round = [row("trade_buy", 3, "100", "50"), row("trade_buy", 4, "100", "70"), row("trade_sell", 5, "50", "40"), row("trade_sell", 6, "150", "240")];
  assert.deepEqual(marks([...earlier, ...round]),
    [["buy", "50", "100"], ["buy", "70", "100"], ["sell", "40", "50"], ["sell", "240", "150"]]);
});

test("a full exit that leaves a crumb still ends the round, a part sale does not", () => {
  const crumb = [row("trade_buy", 1, "100000", "10"), row("trade_sell", 2, "99999", "30"), row("trade_buy", 3, "500", "5"), row("trade_sell", 4, "500", "9")];
  assert.deepEqual(marks(crumb), [["buy", "5", "500"], ["sell", "9", "500"]]);
  // The crumb's cost is most of this sale's cost, so its buy belongs to the story.
  const heavy = [row("trade_buy", 1, "100000", "10000"), row("trade_sell", 2, "99950", "9000"), row("trade_buy", 3, "50", "1"), row("trade_sell", 4, "100", "9")];
  assert.equal(marks(heavy)?.length, 4);
  const part = [row("trade_buy", 1, "100", "10"), row("trade_sell", 2, "90", "30"), row("trade_buy", 3, "500", "5"), row("trade_sell", 4, "500", "9")];
  assert.equal(marks(part)?.length, 4);
});

test("an earlier sale nothing priced stays in the round without an amount", () => {
  const rows = [row("trade_buy", 1, "2", "6"), row("trade_sell", 2, "1", null), row("trade_sell", 3, "1", "5")];
  assert.deepEqual(marks(rows), [["buy", "6", "2"], ["sell", null, "1"], ["sell", "5", "1"]]);
});

test("presale tokens enter at what the wallet paid, and an unpriced buy tells no story", () => {
  const claimed = [row("presale_commit", 1, null, "40", { quote_amount: "100" }), row("presale_claim", 2, "1000", null, { quote_refund: "50" }), row("trade_sell", 3, "1000", "90")];
  assert.deepEqual(saleRound(claimed)?.map(t => [t.side, t.presale, t.usd]), [["buy", true, "20"], ["sell", false, "90"]]);
  assert.equal(saleRound([row("trade_buy", 1, "100", null), row("trade_sell", 2, "100", "30")]), null);
});

/** The shown sale, its ledger, then a $2 price at every sampled time. */
function database(rows: ReturnType<typeof row>[], shown: object | null = {}) {
  const read = async (sql: string, params: unknown[]) => {
    if (sql.includes("smart_money")) return { rows: [{ checkpoint: "999", trades: shown ? [{ wallet: WALLET, coin: COIN, decimals: 0, side: "sell", profitUsd: "1", ...shown }] : [] }] };
    if (sql.includes("blast_pnl_activity")) return { rows };
    return { rows: (params[0] as string[]).map((coin, i) => ({ coin, cut: String((params[1] as number[])[i]), price: "2" })) };
  };
  return { read } as unknown as ReadableDatabase;
}

test("the line runs from the first buy to the sale and passes through each trade at its price", async () => {
  const rows = [row("trade_buy", 1_000_000, "100", "100"), row("trade_sell", 5_800_000, "100", "300")];
  const replay = await readSaleReplay(database(rows), rows[1]!.activity_id);
  assert.deepEqual([replay.points[0], replay.points.at(-1)], [{ atMs: 1_000_000, priceUsd: 1 }, { atMs: 5_800_000, priceUsd: 3 }]);
  assert.ok(replay.points.slice(1, -1).every(point => point.priceUsd === 2));
  assert.equal(replay.points.length, 49);
  assert.ok(!JSON.stringify(replay).includes(WALLET));
});

test("a sale plays without a known profit: its line needs trades and prices only", async () => {
  const rows = [row("trade_buy", 1_000_000, "100", "100"), row("trade_sell", 5_800_000, "100", "300")];
  const { trades } = await readSaleReplay(database(rows, { profitUsd: null }), rows[1]!.activity_id);
  assert.deepEqual(trades.map(t => [t.side, t.usd]), [["buy", "100"], ["sell", "300"]]);
});

test("a long round keeps its first buy and its sale", async () => {
  const rows = [...Array.from({ length: 150 }, (_, i) => row("trade_buy", 1_000 + i, "10", String(i + 1))), row("trade_sell", 9_000, "1500", "9000")];
  const { trades } = await readSaleReplay(database(rows), rows.at(-1)!.activity_id);
  assert.deepEqual([trades.length, trades[0]!.usd, trades[1]!.usd, trades.at(-1)!.side], [100, "1", "53", "sell"]);
});

test("a hidden sale, a buy and a ledger that ends early are not found", async () => {
  const rows = [row("trade_buy", 1, "100", "100"), row("trade_sell", 2, "100", "300")];
  const sale = rows[1]!.activity_id;
  for (const shown of [null, { side: "buy" }]) await assert.rejects(readSaleReplay(database(rows, shown), sale), /Not found/);
  await assert.rejects(readSaleReplay(database(rows.slice(0, 1)), sale), /Not found/);
});

test("a sale is asked for alone, by its place on chain", () => {
  assert.equal(parseSale(new URLSearchParams("sale=9:1:0:0")), "9:1:0:0");
  assert.equal(parseSale(new URLSearchParams("wallet=" + WALLET)), null);
  for (const bad of ["sale=", "sale=x", "sale=9:1:0:0&wallet=" + WALLET, "sale=9:1:0:0&sale=9:1:0:0"]) {
    assert.throws(() => parseSale(new URLSearchParams(bad)), bad);
  }
});
