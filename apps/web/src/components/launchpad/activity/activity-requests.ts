/** Keep the abort bridge alive through response parsing, including pinned retries. */
export function activityRequests(fetcher: typeof fetch = fetch) {
  const running = new Set<AbortController>();
  async function read<T>(run: (request: typeof fetch) => Promise<T>) {
    const scope = new AbortController();
    running.add(scope);
    const cleanups: (() => void)[] = [];
    try {
      return await run((input, init) => {
        const controller = new AbortController();
        for (const signal of [scope.signal, init?.signal]) {
          if (!signal) continue;
          const abort = () => controller.abort(signal.reason);
          if (signal.aborted) abort();
          else {
            signal.addEventListener("abort", abort, { once: true });
            cleanups.push(() => signal.removeEventListener("abort", abort));
          }
        }
        return fetcher(input, { ...init, signal: controller.signal });
      });
    } finally {
      running.delete(scope);
      for (const cleanup of cleanups) cleanup();
    }
  }
  return { read, cancel() { for (const scope of running) scope.abort(); } };
}
