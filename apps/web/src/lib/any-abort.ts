/**
 * Ends with the first of `signals`, or after `timeoutMs`. `AbortSignal.any` is newer (Safari 17.4) than the oldest
 * browsers we support (`apps/web/AGENTS.md`): drop this for it once those are past it. `release` once the work is over.
 */
export function anyAbort(signals: readonly AbortSignal[], timeoutMs?: number): Readonly<{ signal: AbortSignal; release: () => void }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => {
    clearTimeout(timer);
    for (const signal of signals) signal.removeEventListener("abort", abort);
  };
  const end = (reason: unknown) => {
    release();
    controller.abort(reason);
  };
  const abort = (event: Event) => end((event.currentTarget as AbortSignal).reason);
  const ended = signals.find((signal) => signal.aborted);
  if (ended) end(ended.reason);
  else {
    for (const signal of signals) signal.addEventListener("abort", abort, { once: true });
    if (timeoutMs !== undefined) timer = setTimeout(() => end(new DOMException("Timed out", "TimeoutError")), timeoutMs);
  }
  return { signal: controller.signal, release };
}
