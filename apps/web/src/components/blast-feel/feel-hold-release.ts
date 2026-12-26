/**
 * What a charged release does, in order (R3-13), with every effect injected so
 * the order is a test:
 *
 * 1. **the quote**. A refusal plays `error` and hands its own words to
 *    `refused`. Nothing is sent.
 * 2. **the commit**, whose own answer is the success signal, and the commit
 *    reports it (the host plays `land` or `error`, toasts, and the sale's
 *    figures move only when a route says so). A commit that throws is a
 *    failure nobody reported: `error`, and the generic sentence.
 */

import type { FeelSignal } from "./feel-cues.ts";

/** The words for a commit that failed without saying why. */
export const FEEL_HOLD_FAILED = "That didn’t go through. Nothing was sent.";

export type HeldReleaseDeps = Readonly<{
  amountUsd: number;
  play: (signal: FeelSignal) => void;
  quote: (amountUsd: number) => string | null | Promise<string | null>;
  commit: (amountUsd: number) => Promise<void>;
  refused: (message: string) => void;
}>;

export type HeldReleaseOutcome = "refused" | "committed" | "failed";

export async function runHeldRelease(deps: HeldReleaseDeps): Promise<HeldReleaseOutcome> {
  let refusal: string | null;
  try {
    refusal = (await deps.quote(deps.amountUsd)) ?? null;
  } catch {
    refusal = FEEL_HOLD_FAILED;
  }
  if (refusal !== null) {
    deps.play({ kind: "error" });
    deps.refused(refusal);
    return "refused";
  }
  try {
    await deps.commit(deps.amountUsd);
    return "committed";
  } catch {
    deps.play({ kind: "error" });
    deps.refused(FEEL_HOLD_FAILED);
    return "failed";
  }
}
