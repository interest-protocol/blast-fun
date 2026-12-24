import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { MarketBatch } from "./source.ts";

// Count committed v2 checkpoints, not HTTP acknowledgements. A single POST
// can recover a prior write and commit the next checkpoint, or do neither.
export function marketCoverage(accept: (batch: MarketBatch) => Promise<void>) {
  let last: number | undefined;
  let at: number | undefined;
  let accepted = 0;
  let missing = 0;
  let incomplete = 0;
  let failures = 0;

  async function commit(batch: MarketBatch) {
    try {
      await accept(batch);
    } catch (error) {
      failures++;
      throw error;
    }
    if (last !== undefined) missing += batch.checkpoint - last - 1;
    last = batch.checkpoint;
    at = batch.at;
    accepted++;
    if (!batch.complete) incomplete++;
  }

  // Keep the high-water mark across intervals. Idle reports make a stalled
  // receiver visible even when the writer never manages another POST.
  function report() {
    observeMetric("telegram.market.coverage", {
      accepted,
      missing,
      incomplete,
      failures,
      lastCheckpoint: last ?? null,
      ageMs: at === undefined ? null : Date.now() - at,
    });
    accepted = missing = incomplete = failures = 0;
  }
  return { commit, report };
}
