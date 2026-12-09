import assert from "node:assert/strict";
import test from "node:test";

import { withinBudget } from "./optional-source.ts";

test("an optional read past its budget gives way and is told to stop, and a quick one keeps its value", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 200).unref());
  let lapsed: AbortSignal | undefined;
  assert.equal(await withinBudget("test", (signal) => { lapsed = signal; return slow; }, 20, "none"), "none");
  assert.equal(lapsed?.aborted, true, "the read's start deadline lapses with the budget");
  assert.equal(await withinBudget("test", (signal) => { lapsed = signal; return Promise.resolve("count"); }, 20, "none"), "count");
  assert.equal(lapsed?.aborted, false);
});
