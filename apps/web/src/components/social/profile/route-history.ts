// Leave room in the shared portfolio allowance (60 reads/minute per IP).
const START_INTERVAL_MS = 550;
const READS_PER_MINUTE = 40;

function waitForSlot(signal: AbortSignal, delay: number) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>(resolve => {
    const finish = () => {
      if (!signal.aborted && document.hidden) return;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", finish);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(() => {
      document.addEventListener("visibilitychange", finish);
      finish();
    }, delay);
    signal.addEventListener("abort", finish, { once: true });
  });
}

// All fast requests in a mounted wallet share a rolling start budget, including
// the initial selection, scrolls, period changes and retries.
export async function reserveHistoryRead(starts: number[], signal: AbortSignal, wait = waitForSlot) {
  for (;;) {
    signal.throwIfAborted();
    const now = Date.now();
    const minute = starts.at(-READS_PER_MINUTE);
    const delay = Math.max(0, (starts.at(-1) ?? 0) + START_INTERVAL_MS - now, minute == null ? 0 : minute + 60_001 - now);
    if (!delay && !document.hidden) {
      starts.push(now);
      if (starts.length > READS_PER_MINUTE) starts.shift();
      return;
    }
    await wait(signal, delay);
  }
}
