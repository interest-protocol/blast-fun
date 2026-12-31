import { anyAbort } from "#web/lib/any-abort.ts";
import { walletReadConcurrency } from "#web/lib/site.ts";

type Job = { start: () => void };

/** React Query coalesces identical keys. Pace distinct wallets across both layers and drop closed views. */
export function createWalletReader(limit: number, spacingMs: number) {
  const waiting = new Set<Job>();
  let active = 0;
  let nextStart = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function pump() {
    if (timer || active >= limit || !waiting.size) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      document.addEventListener("visibilitychange", pump, { once: true });
      return;
    }
    const delay = nextStart - Date.now();
    if (delay > 0) {
      timer = setTimeout(() => { timer = undefined; pump(); }, delay);
      return;
    }
    const job = waiting.values().next().value!;
    waiting.delete(job);
    nextStart = Date.now() + spacingMs;
    active++;
    job.start();
    pump();
  }

  return function schedule<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      signal.throwIfAborted();
      const cancel = () => { waiting.delete(job); reject(signal.reason); };
      const job = { start: () => {
        signal.removeEventListener("abort", cancel);
        const deadline = anyAbort([signal, AbortSignal.timeout(12_000)]).signal;
        Promise.resolve().then(() => read(deadline)).then(resolve, reject).finally(() => { active--; pump(); });
      } };
      waiting.add(job);
      signal.addEventListener("abort", cancel, { once: true });
      pump();
    });
  };
}

export const walletRead = createWalletReader(walletReadConcurrency(), 180);
