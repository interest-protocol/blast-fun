/**
 * Ends with the first of the signals `given`, or after `timeoutMs`. `AbortSignal.any` is newer (Safari 17.4) than the oldest
 * browsers we support (`apps/web/AGENTS.md`): drop this for it once those are past it.
 * `release` it once the work is over when a signal outlives that work.
 */
export function anyAbort(given: readonly (AbortSignal | null | undefined)[], timeoutMs?: number): Readonly<{ signal: AbortSignal; release: () => void }> {
  const signals = given.filter((signal) => signal != null);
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
  const abort = (event: Event) => end((event.target as AbortSignal).reason);
  const ended = signals.find((signal) => signal.aborted);
  if (ended) end(ended.reason);
  else {
    for (const signal of signals) signal.addEventListener("abort", abort, { once: true });
    if (timeoutMs !== undefined) timer = setTimeout(() => end(new DOMException("Timed out", "TimeoutError")), timeoutMs);
  }
  return { signal: controller.signal, release };
}

/** Runs `work`, the reading of its answer included, until such an end. Then it cancels what `work` left unread, such as an error's body, and lets go of the signals. */
export async function withAnyAbort<Answer>(given: readonly (AbortSignal | null | undefined)[], timeoutMs: number | undefined, work: (signal: AbortSignal) => Promise<Answer>): Promise<Answer> {
  const over = new AbortController();
  try {
    return await work(anyAbort([...given, over.signal], timeoutMs).signal);
  } finally {
    over.abort();
  }
}
