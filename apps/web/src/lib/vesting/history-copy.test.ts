import assert from "node:assert/strict";
import test from "node:test";

import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";

import { historyDecimals, historyEntry, historySymbol } from "./history-copy.ts";

const ME = `0x${"1".repeat(64)}`;
const THEM = `0x${"2".repeat(64)}`;
const COIN = `0x${"c".repeat(64)}::coin::COIN`;
const TOTAL = "10000000000000";

const event = (patch: Partial<VestingHistoryEvent>): VestingHistoryEvent => ({
  event_id: "9:1:0", kind: "claimed", timestamp_ms: "1766066520000", digest: "digest",
  schedule_id: `0x${"a".repeat(64)}`, presale_id: null, coin_type: COIN, coin_symbol: "PILOT",
  coin_decimals: 9, coin_icon_url: null, beneficiary: ME, creator: THEM, refund_recipient: THEM,
  total: TOTAL, amount: null, refunded: null, released: null, ...patch,
});

test("a claim shows what it paid and what the schedule had paid by then", () => {
  assert.deepEqual(historyEntry(event({ amount: "1250", released: "3000" }), ME), {
    word: "Claimed", person: { label: "Beneficiary", address: ME },
    paid: { label: "Paid", atoms: "3000" }, figure: { label: "Claimed", atoms: "1250" },
  });
  // Before the running total is known the column is empty, never zero.
  assert.equal(historyEntry(event({ amount: "1250" }), ME).paid, null);
});

test("a new schedule names the other side, and a presale never names its transaction sender", () => {
  const started = (patch: Partial<VestingHistoryEvent>) => historyEntry(event({ kind: "created", ...patch }), ME);
  assert.deepEqual(started({ creator: ME, beneficiary: THEM }), {
    word: "Created", person: { label: "Beneficiary", address: THEM }, paid: null, figure: { label: "Total", atoms: TOTAL },
  });
  assert.deepEqual(started({}).person, { label: "From", address: THEM });
  assert.equal(started({}).word, "Received");
  const presale = started({ presale_id: "0xpresale", creator: THEM });
  assert.equal(presale.word, "Presale");
  assert.deepEqual(presale.person, { label: "Beneficiary", address: ME });
});

test("a cancellation shows the paid and refunded parts, and a refund to someone else names them", () => {
  const canceled = (patch: Partial<VestingHistoryEvent>) => historyEntry(event({ kind: "canceled", ...patch }), ME);
  assert.deepEqual(canceled({ amount: "1200", refunded: "8800", released: "1200" }), {
    word: "Canceled", person: { label: "Refund to", address: THEM },
    paid: { label: "Paid", atoms: "1200" }, figure: { label: "Refund", atoms: "8800" },
  });
  assert.deepEqual(canceled({ refunded: "8800", beneficiary: THEM, refund_recipient: ME }).person, { label: "Beneficiary", address: THEM });
  // Nothing went back, so nobody is named as refunded.
  assert.deepEqual(canceled({ refunded: "0", released: TOTAL }).person, { label: "Beneficiary", address: ME });
});

test("a closed schedule states what it paid once", () => {
  const { word, paid, figure } = historyEntry(event({ kind: "closed", released: TOTAL }), ME);
  assert.deepEqual({ word, paid, figure }, { word: "Closed", paid: null, figure: { label: "Paid", atoms: TOTAL } });
});

test("a coin without metadata keeps its type's name and stays in atoms", () => {
  const bare = event({ coin_symbol: null, coin_decimals: null });
  assert.equal(historySymbol(bare), "COIN");
  assert.equal(historyDecimals(bare), null);
});
