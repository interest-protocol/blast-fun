import assert from "node:assert/strict";
import test from "node:test";

import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";

import { historyDate, historyLine } from "./vesting-history.ts";

const ME = `0x${"1".repeat(64)}`;
const THEM = `0x${"2".repeat(64)}`;
const COIN = `0x${"c".repeat(64)}::coin::COIN`;

const event = (patch: Partial<VestingHistoryEvent>): VestingHistoryEvent => ({
  event_id: "9:1:0", kind: "claimed", timestamp_ms: "1766066520000", digest: "digest",
  schedule_id: `0x${"a".repeat(64)}`, presale_id: null, coin_type: COIN, coin_symbol: "PILOT",
  coin_decimals: 9, coin_icon_url: null, beneficiary: ME, creator: THEM, refund_recipient: THEM,
  total: "10000000000000", amount: null, refunded: null, released: null, ...patch,
});

const words = (patch: Partial<VestingHistoryEvent>, wallet = ME) => {
  const { lead, line, peer, side } = historyLine(event(patch), wallet);
  return { side, lead, line, peer };
};

test("a claim names the coin, the amount and how much of the schedule is paid", () => {
  assert.deepEqual(words({ amount: "1250000000000", released: "3000000000000" }),
    { side: "Claimed", lead: "1,250 PILOT", line: "3,000 of 10,000 claimed", peer: null });
  // The creator sees who claimed from the schedule they funded.
  assert.deepEqual(words({ amount: "1250000000000", released: "3000000000000" }, THEM).peer, "by 0x1111…1111");
});

test("created schedules say who they pay, and a presale never names its transaction sender", () => {
  assert.deepEqual(words({ kind: "created", creator: ME, beneficiary: THEM }, ME),
    { side: "Created", lead: "10,000 PILOT", line: "for 0x2222…2222", peer: null });
  assert.equal(words({ kind: "created", creator: ME, beneficiary: ME }).line, "for yourself");
  assert.equal(words({ kind: "created" }).line, "from 0x2222…2222");
  assert.deepEqual(words({ kind: "created", presale_id: "0xpresale", creator: ME }),
    { side: "Presale vesting", lead: "10,000 PILOT", line: "to you", peer: null });
});

test("a cancellation lists only the parts that moved, and who they went to", () => {
  assert.deepEqual(words({ kind: "canceled", amount: "1200000000000", refunded: "8800000000000", refund_recipient: THEM }),
    { side: "Canceled", lead: "1,200 PILOT paid", line: "8,800 PILOT refunded", peer: "refund to 0x2222…2222" });
  assert.deepEqual(words({ kind: "canceled", beneficiary: THEM, amount: "0", refunded: "10000000000000", refund_recipient: ME }, ME),
    { side: "Canceled", lead: "10,000 PILOT refunded", line: null, peer: "for 0x2222…2222" });
});

test("hidden amounts mask the figures and keep the words", () => {
  const line = historyLine(event({ kind: "created", creator: ME, beneficiary: THEM }), ME, true);
  assert.equal(line.lead, "•••• PILOT");
  assert.equal(line.line, "for 0x2222…2222");
});

test("a closed schedule states what it paid in full", () => {
  assert.deepEqual(words({ kind: "closed", released: "10000000000000" }),
    { side: "Closed", lead: "10,000 PILOT", line: "fully claimed", peer: null });
});

test("without decimals the figure stays in atoms under the coin type's name", () => {
  const line = historyLine(event({ coin_symbol: null, coin_decimals: null, amount: "1500", released: "1500" }), ME);
  assert.equal(line.symbol, "COIN");
  assert.equal(line.lead, "1,500 atoms COIN");
});

test("dates are concrete: day, month and time, with the year once it is not this year", () => {
  const at = new Date(2026, 11, 18, 14, 2);
  assert.equal(historyDate(at, at.getTime()), "18 Dec, 14:02");
  assert.equal(historyDate(new Date(2025, 10, 3, 9, 15), at.getTime()), "3 Nov 2025, 09:15");
});
