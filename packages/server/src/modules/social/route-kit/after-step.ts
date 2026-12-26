import { setTimeout as pause } from "node:timers/promises";

import type { ClientWithCoreApi } from "@mysten/sui/client";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { nameSuiError, nodeLacksObject } from "@blast/core/lib/sui/errors.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

/** The most a step waits for the node to show the step before it. */
const STEP_WAIT_MS = 6_000;

/**
 * Waits until the node serves the transaction the next one builds on, as Mysten
 * asks before a transaction that takes what an earlier one made (`@mysten/sui`,
 * docs/clients/executing.md, "waitForTransaction"). Wait on the client that
 * builds next. Running out of time decides nothing: the build after it does.
 */
export async function waitForStep(client: ClientWithCoreApi, digest: string, signal: AbortSignal): Promise<void> {
  const startedAt = performance.now();
  const outcome = await client.core.waitForTransaction({ digest, signal, timeout: STEP_WAIT_MS }).then(() => "shown", () => "not_shown");
  signal.throwIfAborted();
  observeMetric("social.step_wait", { outcome, durationMs: Math.round(performance.now() - startedAt) });
}

/** Pauses between builds, 2.25 s in all. The steps refused on 2026-12-20 and 23 went through 0.6 and 0.8 s later. */
export const REBUILD_PAUSES_MS = [150, 300, 600, 1_200];

export type FollowingStep = Readonly<{ flow: "launch" | "presale"; step: string; signal: AbortSignal }>;

/** Notes which step stopped and what stopped it, by class alone, and answers what the caller is told. */
function stoppedBuild({ flow, step }: FollowingStep, builds: number, error: unknown, behind: boolean): unknown {
  const cause = error instanceof Error && error.cause !== undefined ? { cause: errorLabel(error.cause) } : {};
  observeMetric("social.step_build", { flow, step, outcome: "refused", builds, error: errorLabel(nameSuiError(error)), ...cause });
  return behind ? new SocialRouteError("service_unavailable", { extra: { reason: "step_saved" } }) : error;
}

/**
 * Builds a step on what the step before it made, and again while the node says
 * it does not have that yet.
 *
 * Ours, not Mysten's: their wait ends when one read finds the transaction, and
 * the build is another request, which can reach a machine behind the node's
 * address that is still without it. Only building repeats, before anything is
 * signed or saved. `build` must start from a new transaction each time: a
 * failed build leaves the old one half resolved.
 *
 * A node that stays behind is `service_unavailable` with `reason: "step_saved"`:
 * the coin exists, and asking again goes on from it.
 */
export async function buildAfterStep<Built>(following: FollowingStep, build: () => Promise<Built>): Promise<Built> {
  const { flow, step, signal } = following;
  for (let builds = 1; ; builds += 1) {
    try {
      const built = await build();
      if (builds > 1) observeMetric("social.step_build", { flow, step, outcome: "rebuilt", builds });
      return built;
    } catch (error) {
      if (error instanceof SocialRouteError) throw error;
      const behind = nodeLacksObject(error);
      const pauseMs = behind ? REBUILD_PAUSES_MS[builds - 1] : undefined;
      if (pauseMs === undefined) throw stoppedBuild(following, builds, error, behind);
      await pause(pauseMs, undefined, { signal });
    }
  }
}
