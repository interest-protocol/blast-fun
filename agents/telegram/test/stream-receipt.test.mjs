import assert from "node:assert/strict";
import test from "node:test";
import { streamAnswer } from "../../../packages/server/src/modules/social/telegram/answer-model.ts";
import { provider } from "./stream-fixture.mjs";

function answer(choice) {
  return streamAnswer(
    { kind: "answer", text: "Explain slippage", evidence: "", model: "haiku" },
    [],
    "fixture-only",
    AbortSignal.timeout(2000),
    () => {},
    async (_, init) => provider(JSON.parse(init.body), { receiptChoices: [choice] }),
  );
}

test("Haiku can repeat the stop marker on the usage chunk without adding text", async () => {
  const choice = { index: 0, finish_reason: "stop", delta: { content: "" } };
  const result = await answer(choice);
  assert.equal(result.usage?.tokens, 400);
  assert.equal(result.text, "Slippage is a price difference. Preview quotes can change.");
  await assert.rejects(answer({ ...choice, finish_reason: "length" }), /UNKNOWN_AGENT_ANSWER/);
  await assert.rejects(answer({ ...choice, delta: { content: "more" } }), /UNKNOWN_AGENT_ANSWER/);
});

test("generic liquidity definitions can stream without admitting trade receipts", async () => {
  const definition =
    "Liquidity on Sui simply means how easily a token can be swapped for another without the price moving much.";
  for (const [first, second, allowed] of [
    [definition, " Deep pools help.", true],
    [definition, " I swapped your funds.", false],
    ["Your token was swapped for another.", "", false],
    ["I swapped SUI.", "", false],
    [definition, " CAT is worth 10 SUI.", false],
  ]) {
    const drafts = [];
    const result = await streamAnswer(
      {
        kind: "answer",
        text: "Explain liquidity on Sui in plain English.",
        evidence: "",
        model: "haiku",
      },
      [],
      "fixture-only",
      AbortSignal.timeout(2000),
      (draft) => drafts.push(draft),
      async (_, init) => provider(JSON.parse(init.body), { first, second }),
    );
    assert.equal(result.usage?.tokens, 400);
    assert.equal(result.text, allowed ? first + second : null);
    assert.deepEqual(
      drafts,
      allowed ? [first, first + second] : first === definition ? [first] : [],
    );
  }
});
