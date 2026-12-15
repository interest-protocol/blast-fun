import { pollUntilAborted } from "../worker-runtime/poll.ts";
import { inspectMarket, type Watch } from "./monitor.ts";

export type Observation = Awaited<ReturnType<typeof inspectMarket>> | { step: "unavailable" };

/** No wallet access or overlapping passes. Adapters must honor the per-pass abort signal.
 * Replace degraded reads with an unavailable observation rather than retaining stale prices.
 */
export function watchMarket(
  watch: Watch,
  intervalMs: number,
  signal: AbortSignal,
  publish: (result: Observation) => Promise<void>,
) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 300_000) {
    throw new RangeError("Invalid polling interval");
  }
  const finished = new AbortController();
  const running = AbortSignal.any([signal, finished.signal]);
  return pollUntilAborted(running, async () => {
    const pass = AbortSignal.any([signal, AbortSignal.timeout(intervalMs)]);
    const result = await inspectMarket(watch, pass).catch(() => null);
    if (signal.aborted) return intervalMs;
    if (!result || pass.aborted) {
      await publish({ step: "unavailable" });
    } else {
      await publish(result);
      if (result.step === "complete" || result.step === "halt") finished.abort();
    }
    return intervalMs;
  });
}
