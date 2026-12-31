import { setTimeout as delay } from "node:timers/promises";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";

import { outlivingRequest } from "../../../../lib/request-work.ts";

const RETRY_MS = 30_000;

type Background = Readonly<{ label: string; everyMs: number; /** An answer older than this is none. */ mostMs: number; now: () => number }>;
/** The last answer, and never a wait: asking for an old one starts the next read, one at a time. A failed read keeps what was there. */
export function background<Value>({ label, everyMs, mostMs, now }: Background, load: (last: Value | null) => Promise<Value>) {
  let last: Readonly<{ value: Value; atMs: number }> | null = null;
  let nextMs = 0;
  let reading: Promise<void> | null = null;
  const kept = () => (last && now() - last.atMs <= mostMs ? last.value : null);
  async function readNext(): Promise<void> {
    const atMs = now();
    try {
      last = { value: await load(kept()), atMs };
      nextMs = atMs + everyMs;
    } catch (error) {
      nextMs = now() + Math.min(everyMs, RETRY_MS);
      observeMetric("read_cache.refresh", { cache: label, outcome: "failed", cause: errorLabel(error) });
    } finally {
      reading = null;
    }
  }
  function latest(): Value | null {
    if (!reading && now() >= nextMs) reading = outlivingRequest(readNext);
    return kept();
  }
  /** Waits for the very first answer, but not long. */
  async function first(waitMs: number): Promise<Value | null> {
    const found = latest();
    if (last || !reading) return found;
    const waited = new AbortController();
    await Promise.race([reading, delay(waitMs, undefined, { signal: waited.signal, ref: false }).catch(() => undefined)]);
    waited.abort();
    return kept();
  }
  return { latest, first };
}
