import assert from "node:assert/strict";
import test from "node:test";

import { withinBudget } from "./optional-source.ts";

test("an optional read past its budget gives way, and a quick one keeps its value", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 200).unref());
  assert.equal(await withinBudget("test", slow, 20, "none"), "none");
  assert.equal(await withinBudget("test", Promise.resolve("count"), 20, "none"), "count");
});
