import assert from "node:assert/strict";
import test from "node:test";

import type { PublicVesting } from "@blast/core/modules/vesting/model.ts";

import { scheduleRows, schedulesPaying } from "./received-schedules.ts";

const MINE = `0x${"1".repeat(64)}`;
const THEIRS = `0x${"2".repeat(64)}`;

const schedule = (id: string, beneficiary: string, creator: string | null): PublicVesting => ({
  schedule_id: id, coin_type: "0x2::sui::SUI", beneficiary, creator,
  total: "1000", released: "0", refunded: "0", refund_recipient: null, cancel_cap_id: null,
  terms: { kind: "linear", start_ms: "0", cliff_ms: "0", period_ms: "1", periods: "1000" },
  status: "active", created_timestamp_ms: "0", created_digest: null,
  coin_name: "Sui", coin_symbol: "SUI", coin_decimals: 9, coin_icon_url: null, indexed: true,
});

test("a schedule this wallet created for someone else is money going out, so it is not listed", () => {
  // The read answers "beneficiary OR creator": both rows come back for the same wallet.
  const body = { wallet: MINE, schedules: [schedule("a", MINE, THEIRS), schedule("b", THEIRS, MINE)] };
  assert.deepEqual(schedulesPaying(body).map((row) => row.schedule_id), ["a"]);
});

test("a wallet that is both creator and beneficiary still pays this wallet", () => {
  const body = { wallet: MINE, schedules: [schedule("self", MINE, MINE)] };
  assert.deepEqual(schedulesPaying(body).map((row) => row.schedule_id), ["self"]);
});

test("with no wallet named, nothing is claimed either way", () => {
  // Direction is unknowable, and showing outgoing money as incoming is worse than showing none.
  assert.deepEqual(schedulesPaying({ wallet: null, schedules: [schedule("a", MINE, null)] }), []);
});

test("active receipts, schedules created and history retain the wallet's role", () => {
  const body = { wallet: MINE, schedules: [
    schedule("incoming", MINE, THEIRS),
    schedule("outgoing", THEIRS, MINE),
    { ...schedule("finished", MINE, THEIRS), status: "closed" as const },
    { ...schedule("canceled", THEIRS, MINE), status: "canceled" as const },
  ] };
  assert.deepEqual(scheduleRows(body, "receiving").map(row => row.schedule_id), ["incoming"]);
  assert.deepEqual(scheduleRows(body, "created").map(row => row.schedule_id), ["outgoing", "canceled"]);
  assert.deepEqual(scheduleRows(body, "history").map(row => row.schedule_id), ["finished", "canceled"]);
});

test("a self-grant duplicated across roles has one schedule and one claim target", () => {
  const row = schedule("self", MINE, MINE);
  const body = { wallet: MINE, schedules: [row, { ...row }] };
  assert.deepEqual(scheduleRows(body, "receiving"), [row]);
  assert.deepEqual(scheduleRows(body, "created"), [row]);
  assert.deepEqual(scheduleRows({ ...body, wallet: THEIRS }, "receiving"), []);
});
