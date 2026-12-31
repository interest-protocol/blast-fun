import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { answersPadList, padCoinsOf, padLedgerPage, plainPadTrade, type PadLedgerList } from "./pads.ts";

/** Answers of a blast-infra reader over its own test chain (interest-protocol/blast-infra#447), each list cut to a row of every kind. */
const ANSWERS = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/pad-answers.json", import.meta.url), "utf8")) as Record<PadLedgerList | "creator", Record<string, unknown>>;

/** Answers of the same reader's tests, cut to the rows that differ in what is `null`: every figure it can be unsure of, alone and together. */
const UNKNOWN = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/pad-answers-unknown.json", import.meta.url), "utf8")) as readonly { list: PadLedgerList; sort?: string; body: Record<string, unknown> }[];

test("everything blast-infra can be unsure of is taken as it says it", () => {
  assert.deepEqual([...new Set(UNKNOWN.map(({ list }) => list))].sort(), ["holders", "traders", "trades", "wallet"]);
  for (const { list, sort, body } of UNKNOWN) {
    const known = body.wallets_checkpoint !== null || body.holders === null;
    assert.deepEqual(padLedgerPage(list, body, sort), known ? body : null, JSON.stringify(body));
    if (list === "wallet") continue;
    const asked = new Map(sort ? [["sort", sort]] : [["limit", "25"]]);
    assert.ok(answersPadList(list, asked, body), JSON.stringify(body));
    if (list === "trades") for (const row of body.trades as Record<string, unknown>[]) assert.deepEqual(plainPadTrade(row).labels, []);
  }
  assert.ok(UNKNOWN.some(({ body }) => body.holders === null));
  assert.deepEqual(padLedgerPage("holders", { wallets_checkpoint: null, holders: null }), { wallets_checkpoint: null, holders: null });
});

test("a plain page of an older reader is taken, and one that says a profit it isn't sure of is not", () => {
  const plain = new Map([["limit", "25"]]);
  assert.ok(answersPadList("trades", plain, { trades: [{ cursor: "9-1-2" }] }));
  assert.ok(!answersPadList("trades", new Map([["side", "buy"]]), { trades: [{ cursor: "9-1-2" }] }));
  const row = { trader: null, timestamp_ms: 1, history_known: false, gain_usd: "3", realized_usd: null };
  assert.ok(!answersPadList("trades", plain, { wallets_checkpoint: null, trades: [row] }));
});

test("what blast-infra answers is taken as it is, and nothing of it while its ledger is too far back", () => {
  for (const list of ["trades", "holders", "traders", "wallet"] as const) {
    const answer = ANSWERS[list];
    assert.deepEqual(padLedgerPage(list, answer), answer, list);
    assert.equal(padLedgerPage(list, { ...answer, wallets_checkpoint: null }), null, list);
    assert.equal(padLedgerPage(list, { ...answer, wallets_checkpoint: undefined }), null, list);
  }
});

test("a creator's list is told by the creator it names, with coins or without", () => {
  const { creator, ...unnamed } = ANSWERS.creator as { creator: string };
  assert.ok(padCoinsOf(creator, ANSWERS.creator));
  assert.ok(padCoinsOf(creator, { ...ANSWERS.creator, coins: [] }));
  assert.ok(!padCoinsOf(creator, unnamed));
  assert.ok(!padCoinsOf(`0x${"9".repeat(64)}`, ANSWERS.creator));
});
