import { pollUntilAborted } from "../worker-runtime/poll.ts";
import { currentQuote } from "./quotes.ts";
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
  return pollUntilAborted(signal, async () => {
    const pass = AbortSignal.any([signal, AbortSignal.timeout(intervalMs)]);
    const result = await inspectMarket(watch, pass).catch(() => null);
    if (signal.aborted) return intervalMs;
    if (!result || pass.aborted) {
      await publish({ step: "unavailable" });
    } else if (result.buyOnSui && result.buyOnRobinhood) {
      const now = Date.now();
      await publish({
        ...result,
        buyOnSui: currentQuote(result.buyOnSui, now),
        buyOnRobinhood: currentQuote(result.buyOnRobinhood, now),
      });
    } else {
      await publish(result);
    }
    return intervalMs;
  });
}
