import assert from "node:assert/strict";
import test from "node:test";

import { BudgetLapsed, optionalSource, optionalWithinBudget, withinBudget } from "./optional-source.ts";

function captureSources(t: test.TestContext) {
  const info = console.info;
  const enabled = process.env.MISSION_CONTROL_METRICS;
  const sources: string[] = [];
  console.info = (value: unknown) => {
    try {
      const metric = JSON.parse(String(value)) as Record<string, unknown>;
      if (metric.metric === "social.source") sources.push(String(metric.outcome));
    } catch { /* Not a metric line. */ }
  };
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    console.info = info;
    if (enabled === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = enabled;
  });
  return sources;
}

test("an optional read past its budget gives way and is told to stop, and a quick one keeps its value", async () => {
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 200).unref());
  let lapsed: AbortSignal | undefined;
  assert.equal(await withinBudget("test", (signal) => { lapsed = signal; return slow; }, 20, "none"), "none");
  assert.equal(lapsed?.aborted, true, "the read's start deadline lapses with the budget");
  assert.ok(lapsed?.reason instanceof BudgetLapsed);
  assert.equal(await withinBudget("test", (signal) => { lapsed = signal; return Promise.resolve("count"); }, 20, "none"), "count");
  assert.equal(lapsed?.aborted, false);
});

test("a read stopped by its lapsed budget is counted once, as late", async (t) => {
  const sources = captureSources(t);
  const stopped = withinBudget("test", (lapsed) => optionalSource("test", () => new Promise<string>((_, reject) => {
    lapsed.addEventListener("abort", () => reject(new BudgetLapsed("stopped")), { once: true });
  }), "none"), 20, "none");
  assert.equal(await stopped, "none");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(sources, ["late"]);
  assert.equal(await optionalSource("test", () => Promise.reject(new Error("down")), "none"), "none");
  assert.deepEqual(sources, ["late", "unavailable"], "any other failure is still reported");
});

test("a budgeted read that fails after its budget lapsed is counted once, as late; one that fails in time, as unavailable", async (t) => {
  const sources = captureSources(t);
  const failsLate = optionalWithinBudget("test", () => new Promise<string>((_, reject) => setTimeout(() => reject(new Error("db")), 60)), 20, "none");
  assert.equal(await failsLate, "none");
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(sources, ["late"]);
  assert.equal(await optionalWithinBudget("test", () => Promise.reject(new Error("db")), 200, "none"), "none");
  assert.deepEqual(sources, ["late", "unavailable"]);
});
