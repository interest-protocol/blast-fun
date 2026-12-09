import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";

/** An optional read stopped because its page's budget lapsed: `withinBudget` already counted it as late. */
export class BudgetLapsed extends Error {
  override readonly name = "BudgetLapsed";
}

export async function optionalSource<Value>(
  source: string,
  read: () => Promise<Value>,
  unavailable: Value,
): Promise<Value> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof BudgetLapsed) return unavailable;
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
      lapsed.abort(new BudgetLapsed(`${source}: past its ${ms} ms budget`));
    }, ms);
  });
  try {
    return await Promise.race([read(lapsed.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * An optional read with its own budget: its value, or `unavailable` once `ms` pass or it fails. A failure that
 * arrives after the budget lapsed is the lapse's, already counted as late, so it is not counted again.
 */
export function optionalWithinBudget<Value>(source: string, read: () => Promise<Value>, ms: number, unavailable: Value): Promise<Value> {
  return withinBudget(source, (lapsed) => optionalSource(source, async () => {
    try {
      return await read();
    } catch (error) {
      throw lapsed.aborted ? new BudgetLapsed(`${source}: failed after its budget lapsed`, { cause: error }) : error;
    }
  }, unavailable), ms, unavailable);
}
