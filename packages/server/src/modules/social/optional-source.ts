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
 * An optional read's value, or `unavailable` once `ms` pass: the read runs on and its late result is dropped.
 * Give it a read that never rejects (`optionalSource`).
 */
export async function withinBudget<Value>(source: string, read: Promise<Value>, ms: number, unavailable: Value): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Value>((resolve) => {
    timer = setTimeout(() => {
      observeMetric("social.source", { source, outcome: "late" });
      resolve(unavailable);
    }, ms);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
