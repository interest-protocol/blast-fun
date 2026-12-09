import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";

export async function optionalSource<Value>(
  source: string,
  read: () => Promise<Value>,
  unavailable: Value,
): Promise<Value> {
  try {
    return await read();
  } catch (error) {
    observeMetric("social.source", {
      source,
      outcome: "unavailable",
      error: errorLabel(error),
    });
    return unavailable;
  }
}

/**
 * An optional read's value, or `unavailable` once `ms` pass. One deadline: it records `late`, then aborts the
 * read's `lapsed` signal, so a read still waiting to start never starts; a running one ends on its own and its
 * late result is dropped. Give it a read that never rejects (`optionalSource`).
 */
export async function withinBudget<Value>(source: string, read: (lapsed: AbortSignal) => Promise<Value>, ms: number, unavailable: Value): Promise<Value> {
  const lapsed = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Value>((resolve) => {
    timer = setTimeout(() => {
      observeMetric("social.source", { source, outcome: "late" });
      resolve(unavailable);
      lapsed.abort(new Error(`${source}: past its ${ms} ms budget`));
    }, ms);
  });
  try {
    return await Promise.race([read(lapsed.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}
