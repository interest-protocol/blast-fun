import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { padCoinsOf, padLedgerPage, type PadLedgerList } from "./pads.ts";

/** Answers of a blast-infra reader over its own test chain (interest-protocol/blast-infra#447), each list cut to a row of every kind. */
const ANSWERS = JSON.parse(readFileSync(new URL("../../../test/fixtures/modules/launchpad-contract/pad-answers.json", import.meta.url), "utf8")) as Record<PadLedgerList | "creator", Record<string, unknown>>;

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
