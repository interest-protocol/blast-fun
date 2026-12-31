import assert from "node:assert/strict";
import test from "node:test";

import { newestAnswer } from "./newest-answer.ts";

type Answer = Readonly<{ checkpoint: number; asOf: string }>;
const at = (checkpoint: number, asOf = `at ${checkpoint}`): Answer => ({ checkpoint, asOf });
const newest = (held: Answer | null | undefined, next: Answer | null | undefined) => newestAnswer(held, next, (answer) => answer.checkpoint);

test("answers that come late, stale, failed or out of order leave the newest one, with its own time", () => {
  const shown = [at(100), at(120), at(110), null, at(100), undefined, at(130), at(120)]
    .reduce<(Answer | null)[]>((seen, next) => [...seen, newest(seen.at(-1), next)], []);
  assert.deepEqual(shown.map((answer) => answer?.asOf), ["at 100", "at 120", "at 120", "at 120", "at 120", "at 120", "at 130", "at 130"]);
});

test("what stays is the same object, and an answer of the same point replaces it", () => {
  const held = at(120);
  assert.equal(newest(held, at(119)), held);
  assert.equal(newest(held, null), held);
  const again = at(120, "read again");
  assert.equal(newest(held, again), again);
  assert.equal(newest(null, held), held);
  assert.equal(newest(undefined, null), null);
});
