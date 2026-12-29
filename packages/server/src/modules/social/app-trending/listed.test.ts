import assert from "node:assert/strict";
import test from "node:test";

import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { PRICE_FIGURES_SQL } from "../prices/history.ts";
import { readListedRows } from "./listed.ts";
import { FIRST_COINS } from "./order.ts";

const NOW = 1_798_415_040_000;

test("Blast's list comes with the prices of now, the large ones first, and a coin without a price is left out", async () => {
  let asked: readonly string[] = [];
  const database: ReadableDatabase = { read: async (sql: string, values?: readonly unknown[]) => {
    if (sql !== PRICE_FIGURES_SQL) return { rows: [{ observed_ms: NOW, market_checkpoint: 5, market_timestamp_ms: NOW, presale_checkpoint: 5, presale_timestamp_ms: NOW - 1_000 }] } as never;
    asked = values![0] as readonly string[];
    assert.equal(values![1], NOW - 1_000 - 86_400_000);
    return { rows: asked.map((_, at) => ({ ord: at + 1, price_usd: at === 1 ? null : "2.5", at_24h: at === 0 ? `${NOW - 86_400_000} 2` : null })) } as never;
  } };
  const rows = await readListedRows(database, NOW);
  assert.deepEqual(asked, [...new Set([...FIRST_COINS.map(({ coin_type: type }) => type), ...trackedPoolCoins().map(({ coinType }) => coinType)])]);
  assert.deepEqual(rows.map(({ coin_type: type }) => type), asked.filter((_, at) => at !== 1));
  assert.deepEqual([rows[0]!.symbol, rows[0]!.price_usd, rows[0]!.change_24h_bps, rows[1]!.change_24h_bps], ["SUI", "2.5", 2_500, null]);
  assert.ok(rows.length > FIRST_COINS.length);
});
