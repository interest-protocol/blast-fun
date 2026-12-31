/**
 * Ends with the first of `signals`, or after `timeoutMs`. `AbortSignal.any` is newer (Safari 17.4) than the oldest
 * browsers we support (`apps/web/AGENTS.md`): drop this for it once those are past it. `release` once the work is over.
 */
export function anyAbort(signals: readonly AbortSignal[], timeoutMs?: number): Readonly<{ signal: AbortSignal; release: () => void }> {
  const controller = new AbortController();
  const abort = (event: Event) => controller.abort((event.currentTarget as AbortSignal).reason);
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", abort, { once: true });
  }
  const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
    controller.abort(new DOMException("Timed out", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    release() {
      clearTimeout(timer);
      for (const signal of signals) signal.removeEventListener("abort", abort);
    },
  };
}
