import assert from "node:assert/strict";
import test from "node:test";

import { SimulationError, type ClientWithCoreApi } from "@mysten/sui/client";

import { buildAfterStep, waitForStep } from "./after-step.ts";

const following = () => ({ flow: "launch", step: "register_currency", signal: new AbortController().signal }) as const;
const behind = () => new SimulationError("Object 0x07c not found");

test("a step the node cannot build yet is built again, and only for that reason", async () => {
  let builds = 0;
  assert.equal(await buildAfterStep(following(), async () => {
    builds += 1;
    if (builds === 1) throw behind();
    return "built";
  }), "built");
  assert.equal(builds, 2);

  // A refusal about anything else is the answer, given once and unchanged.
  const refused = new SimulationError("Transaction resolution failed: MoveAbort");
  builds = 0;
  await assert.rejects(buildAfterStep(following(), async () => { builds += 1; throw refused; }), (error) => error === refused);
  assert.equal(builds, 1);
});

test("a node that stays behind ends in an outage that says the coin's step is saved", async () => {
  let builds = 0;
  await assert.rejects(buildAfterStep(following(), async () => { builds += 1; throw behind(); }), {
    code: "service_unavailable", status: 503, extra: { reason: "step_saved" },
  });
  assert.equal(builds, 5);
});

test("waiting for a step ends when the node shows it, when its time is up, or when the caller has gone", async () => {
  const waited: unknown[] = [];
  const node = (answer: () => Promise<unknown>) => ({ core: { waitForTransaction: ({ digest }: { digest: string }) => { waited.push(digest); return answer(); } } }) as unknown as ClientWithCoreApi;
  await waitForStep(node(async () => ({})), "shown", new AbortController().signal);
  await waitForStep(node(async () => { throw new DOMException("The operation timed out.", "TimeoutError"); }), "late", new AbortController().signal);
  await assert.rejects(waitForStep(node(async () => { throw new Error("aborted"); }), "gone", AbortSignal.abort()), { name: "AbortError" });
  assert.deepEqual(waited, ["shown", "late", "gone"]);
});
