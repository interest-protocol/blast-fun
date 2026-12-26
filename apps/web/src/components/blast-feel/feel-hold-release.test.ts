import assert from "node:assert/strict";
import test from "node:test";

import type { FeelSignal } from "./feel-cues.ts";
import { FEEL_HOLD_FAILED, runHeldRelease, type HeldReleaseDeps } from "./feel-hold-release.ts";

/** R3-13: a charged release asks for its quote, then commits. Every effect goes in one log, so the order is the test. */

function rig(overrides: Partial<HeldReleaseDeps> = {}) {
  const log: string[] = [];
  const deps: HeldReleaseDeps = {
    amountUsd: 500,
    play: (signal: FeelSignal) => log.push(`play:${signal.kind}`),
    quote: async (amountUsd) => {
      log.push(`quote:${amountUsd}`);
      return null;
    },
    commit: async (amountUsd) => {
      log.push(`commit:${amountUsd}`);
    },
    refused: (message) => log.push(`refused:${message}`),
    ...overrides,
  };
  return { deps, log };
}

test("R3-13: a release quotes, then commits, and the hold itself never says it went well", async () => {
  const { deps, log } = rig();
  assert.equal(await runHeldRelease(deps), "committed");
  assert.deepEqual(log, ["quote:500", "commit:500"], "the commit host plays land on the route's answer");
});

test("R3-13-AC-5: a quote refusal plays error, says its own words, and commits nothing", async () => {
  const { deps, log } = rig({ quote: async () => "The minimum is $10" });
  assert.equal(await runHeldRelease(deps), "refused");
  assert.deepEqual(log, ["play:error", "refused:The minimum is $10"]);
});

test("R3-13-AC-6: a commit that throws plays error and shows the error path", async () => {
  const { deps, log } = rig({ commit: async () => { throw new Error("down"); } });
  assert.equal(await runHeldRelease(deps), "failed");
  assert.deepEqual(log, ["quote:500", "play:error", `refused:${FEEL_HOLD_FAILED}`]);
});

test("R3-13: a quote that throws refuses", async () => {
  const { deps, log } = rig({ quote: async () => { throw new Error("down"); } });
  assert.equal(await runHeldRelease(deps), "refused");
  assert.deepEqual(log, ["play:error", `refused:${FEEL_HOLD_FAILED}`]);
});
