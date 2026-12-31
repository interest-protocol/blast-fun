import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coreCoin, trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { PRICE_FIGURES_SQL } from "../prices/history.ts";
import { readListedRows } from "./listed.ts";

const firstTypes = [SUI_COIN_TYPE, trackedPoolCoins().at(-1)!.coinType, `0x${"b".repeat(64)}::unknown::UNKNOWN`];
const NOW = 1_798_415_040_000;

test("Blast's list comes with the prices of now, the large ones first, and a coin without a price is left out", async () => {
  let asked: readonly string[] = [];
  const database: ReadableDatabase = { read: async (sql: string, values?: readonly unknown[]) => {
    if (sql !== PRICE_FIGURES_SQL) return { rows: [{ observed_ms: NOW, market_checkpoint: 5, market_timestamp_ms: NOW, presale_checkpoint: 5, presale_timestamp_ms: NOW - 1_000 }] } as never;
    asked = values![0] as readonly string[];
    assert.equal(values![1], NOW - 1_000 - 86_400_000);
    return { rows: asked.map((_, at) => ({ ord: at + 1, price_usd: at === 1 ? null : "2.5", price_as_of_ms: String(NOW - 5_000), at_24h: at === 0 ? `${NOW - 86_400_000} 2` : null, at_24h_as_of_ms: at === 0 ? String(NOW - 86_400_000) : null })) } as never;
  } };
  const rows = await readListedRows(database, NOW, firstTypes);
  assert.deepEqual(asked, [...new Set([...firstTypes.filter((type) => coreCoin(type)), ...trackedPoolCoins().map(({ coinType }) => coinType)])]);
  assert.deepEqual(rows.map(({ coin_type: type }) => type), asked.filter((_, at) => at !== 1));
  assert.deepEqual([rows[0]!.symbol, rows[0]!.price_usd, rows[0]!.price_at_ms, rows[0]!.change_24h_bps, rows[1]!.change_24h_bps], ["SUI", "2.5", NOW - 5_000, 2_500, null]);
  assert.ok(asked.includes(SUI_COIN_TYPE));
});

test("a price that is late for all of them is an error, and one from before a coin's own start isn't its price", async () => {
  const [lag, start] = [{ ms: 0 }, trackedPoolCoins().find(({ trackingStartedAtMs }) => trackingStartedAtMs !== undefined)];
  let priceAt = NOW;
  const database: ReadableDatabase = { read: async (sql: string, values?: readonly unknown[]) => {
    if (sql !== PRICE_FIGURES_SQL) return { rows: [{ observed_ms: NOW + lag.ms, market_checkpoint: 5, market_timestamp_ms: NOW, presale_checkpoint: 5, presale_timestamp_ms: NOW }] } as never;
    return { rows: (values![0] as readonly string[]).map((_, at) => ({ ord: at + 1, price_usd: priceAt === 0 ? null : "2", price_as_of_ms: String(priceAt), at_24h: "1 1", at_24h_as_of_ms: "1" })) } as never;
  } };
  const all = await readListedRows(database, NOW, firstTypes);
  assert.ok(start, "the list has a coin with a start of its own");
  assert.equal(all.find(({ coin_type: type }) => type === start.coinType)?.change_24h_bps, null);
  priceAt = start.trackingStartedAtMs! - 1;
  assert.ok(!(await readListedRows(database, NOW, firstTypes)).some(({ coin_type: type }) => type === start.coinType));
  [priceAt, lag.ms] = [NOW, 31_000];
  await assert.rejects(readListedRows(database, NOW, firstTypes));
  [priceAt, lag.ms] = [0, 0];
  await assert.rejects(readListedRows(database, NOW, firstTypes));
});
