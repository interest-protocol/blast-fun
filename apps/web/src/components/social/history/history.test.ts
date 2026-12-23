import test from "node:test";
import assert from "node:assert/strict";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { HISTORY_LIMIT, visitSchema, type HistoryRecord } from "@blast/core/web/contracts/history.ts";
import { guestRecords, historyQuote, sinceVisit, updateHistory } from "./history.ts";

const key = "0x" + "1".repeat(64) + "::one::ONE";
const coin = { kind: "coin", key, symbol: "ONE", price: "0.00000010", presaleId: null } as const;

test("since visit uses the saved price, preserves direction and distinguishes missing from unchanged", () => {
  assert.deepEqual(sinceVisit("0.00000050", coin.price), { text: "+400%", tone: "up" });
  assert.deepEqual(sinceVisit("0.000000075", coin.price), { text: "−25%", tone: "down" });
  assert.deepEqual(sinceVisit(coin.price, coin.price), { text: "0%", tone: null });
  assert.equal(sinceVisit("1", null), null);
  assert.equal(sinceVisit(null, coin.price), null);
  assert.equal(sinceVisit("1", "0"), null);
});

test("revisits replace one baseline, preserve other tabs and keep the latest 50 of each", () => {
  let records: HistoryRecord[] = updateHistory([], { action: "visit", visit: coin }, 10);
  for (let i = 0; i < 53; i++) {
    records = updateHistory(records, { action: "visit", visit: { kind: "profile", key: "trader" + i } }, 20 + i);
  }
  assert.equal(records.length, HISTORY_LIMIT + 1);
  records = updateHistory(records, { action: "visit", visit: { ...coin, price: "2" } }, 90);
  assert.equal(records.length, HISTORY_LIMIT + 1);
  assert.deepEqual(records[0], { visit: { ...coin, price: "2" }, at: 90 });
  assert.deepEqual(guestRecords(JSON.stringify(records)), records);
  assert.deepEqual(updateHistory(records, { action: "remove", key }, 100), records.slice(1));
  assert.deepEqual(updateHistory(records, { action: "clear" }, 100), []);
  assert.equal(visitSchema.safeParse({ ...coin, key: "https://example.com" }).success, false);
  assert.equal(visitSchema.safeParse({ ...coin, url: "https://example.com" }).success, false);
  assert.deepEqual(guestRecords("garbage"), []);
});

test("only current tradable USD quotes qualify and market cap uses circulating supply", () => {
  const row = { coin_type: key, lifecycle: "migrated", price_usd: "2", price_as_of_ms: 900000, decimals: 2, icon_url: null,
    live_inputs: { circulating_supply: "10000" } } as unknown as HomeCoin;
  assert.equal(historyQuote(row, undefined, 900000, 900000)?.cap, "200.00");
  assert.equal(historyQuote(row, undefined, 900000, 900000)?.verified, false);
  assert.equal(historyQuote({ ...row, verified_team: true }, undefined, 900000, 900000)?.verified, true, "a visited coin carries the mark its position has");
  assert.ok(historyQuote({ ...row, price_as_of_ms: 100000 }, undefined, 900000, 900000)?.quiet);
  assert.equal(historyQuote(row, undefined, 100000, 900000), null);
  assert.equal(historyQuote(row, null, 900000, 900000), null);
  assert.equal(historyQuote({ ...row, lifecycle: "open", presale_id: "sale" }, undefined, 900000, 900000), null);
  assert.equal(historyQuote(Object.assign({}, row, { retainedMarketAsOf: 800000 }), undefined, 900000, 900000), null);
});
