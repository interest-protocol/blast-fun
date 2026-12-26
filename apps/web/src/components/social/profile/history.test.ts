import assert from "node:assert/strict";
import test from "node:test";

import type { AccountHistory, HistoryEvent } from "@blast/core/web/contracts/account-history.ts";
import { historyCsv } from "./history.ts";

const event: HistoryEvent = {
  id: "first", wallet: "0x" + "a".repeat(64), timestamp_ms: "1000", kind: "trade_buy",
  digest: "tx", coin_type: "0x1::coin::A", symbol: ' =sum(1,2)"', decimals: 9,
  coin_atoms: "12345678909876543210999", quote_atoms: "2000000", quote_type: "USDC",
  refund_atoms: null, usd_value: null, venue: "cetus",
};
const page = (next: string | null, id: string): AccountHistory => ({
  scope: "blast_activity", events: [{ ...event, id }], next,
});

test("export follows each page and preserves atoms, unsafe symbols, missing values and UTC", async () => {
  const calls: (string | null)[] = [];
  const file = await historyCsv(async (cursor) => {
    calls.push(cursor);
    return cursor ? page(null, "last") : page("older", "first");
  }, () => true);
  assert.deepEqual(calls, [null, "older"]);
  const lines = (await file.text()).split("\r\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[1]?.includes('"1970-01-01T00:00:01.000Z"'));
  assert.ok(lines[1]?.includes('"\' =sum(1,2)"""'));
  assert.ok(lines[1]?.includes('"12345678909876543210999","9","USDC","2000000","","","","","cetus"'));
  assert.ok(lines[2]?.endsWith('"Unavailable","last"'));
});

test("a missing page, repeated cursor or viewer switch discards the export", async () => {
  await assert.rejects(historyCsv(async (cursor) => {
    if (cursor) throw new Error("refused");
    return page("older", "first");
  }, () => true), /refused/);
  await assert.rejects(historyCsv(async () => page("same", "row"), () => true), /advance/);
  let current = true;
  await assert.rejects(historyCsv(async () => {
    current = false;
    return page(null, "row");
  }, () => current), /Account changed/);
});

test("CSV records the transfer checkpoint and refuses to mix coverage across pages", async () => {
  const paid = page(null, "paid");
  const covered = { ...paid, events: paid.events.map(event => ({ ...event, transfers_from: "78000" })), transfers_through: "85000" };
  const csv = await historyCsv(async () => covered, () => true);
  assert.ok((await csv.text()).includes('"78000","85000","paid"'));
  await assert.rejects(historyCsv(async cursor => cursor ? covered : page("older", "first"), () => true), /coverage/);
});
