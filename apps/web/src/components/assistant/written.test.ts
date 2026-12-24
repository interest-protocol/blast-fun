import assert from "node:assert/strict";
import test from "node:test";

import type { AnswerPart } from "@blast/core/modules/assistant/contract.ts";

import { nextStep, stepsOf, writtenSoFar } from "./written.ts";

const parts: readonly AnswerPart[] = [
  { kind: "headline", text: "JOEY is up a lot." },
  { kind: "facts", name: "JOEY", icon: null, facts: [{ name: "Market cap", value: "$4.2M" }] },
  { kind: "words", text: "Nobody big sold.\nHolders grew." },
];

test("an answer writes itself word by word and ends exactly as it was sent", () => {
  const total = stepsOf(parts);
  let step = 0;
  let before = 0;
  while (step < total) {
    step = nextStep(step, total);
    const written = writtenSoFar(parts, step);
    // Only the last piece is ever half there, and never a card.
    written.slice(0, -1).forEach((part, index) => assert.equal(part, parts[index]));
    const length = JSON.stringify(written).length;
    assert.ok(length >= before);
    before = length;
  }
  assert.deepEqual(writtenSoFar(parts, step), parts);
  assert.deepEqual(writtenSoFar(parts, 2), [{ kind: "headline", text: "JOEY is " }]);
  assert.deepEqual(writtenSoFar(parts, 6), [parts[0]], "a card waits until it can show whole");
});

test("a long answer that arrives at once is written within three seconds", () => {
  let step = 0;
  let ticks = 0;
  for (; step < 600; ticks += 1) step = nextStep(step, 600);
  assert.ok(ticks * 40 < 3_000, `${ticks} ticks`);
});
