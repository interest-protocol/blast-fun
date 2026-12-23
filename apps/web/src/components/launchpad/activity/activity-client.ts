import { CursorError } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { readClassifiedActivity, readCurveFlow, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import type { V1Answer } from "@blast/core/modules/launchpad-contract/v1.ts";
import type { RoutedRead } from "@blast/core/modules/launchpad-contract/read.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";

import type { FlowOutcome, PageOutcome } from "./activity-model";

/**
 * The Activity destination's reads in the browser, blast-infra's `/v1`
 * answers relayed by this app's `/api/launchpad/market` routes, through the
 * validated client (`browser-activity.ts`):
 * the launch's classified activity (the venue pool's swaps after migration
 * included) and the curve summary's windowed flow. A starting, unreachable, lagging-beyond-use or
 * refusing engine is a failed read with its reason, never an empty list.
 */

function outcome<T, Row>(
  read: RoutedRead<V1Answer<T>>,
  rows: (value: T) => Readonly<{ rows: readonly Row[]; next: string | null }>,
): PageOutcome<Row> {
  if (read.status === "unavailable") return { kind: "failed", reason: read.provenance.reason ?? "unavailable" };
  if (read.data.kind === "refused") return { kind: "failed", reason: read.data.error.code };
  return { kind: "rows", ...rows(read.data.value), provenance: read.provenance, lagging: read.status === "stale" };
}

async function guarded<T>(read: () => Promise<T>): Promise<T | Readonly<{ kind: "failed"; reason: string }>> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof CursorError) return { kind: "failed", reason: "invalid_parameter" };
    throw error;
  }
}

const FEE_PROBE_INTERVAL_MS = 5 * 60_000;

/** Optional facts, richest first. A relay may know a flag without the others: main has no fees, an older dev no dollars. */
const OPTIONAL_FACTS = [
  { tradeFees: true, labelReasons: true, volumeUsd: true },
  { labelReasons: true, volumeUsd: true },
  { tradeFees: true, labelReasons: true },
  { labelReasons: true },
  { tradeFees: true },
  {},
] as const;

/** Only the capability is shared. Each cursor and launch still gets its own validated read. */
export function createActivityReader(launchId: string, now = Date.now, fees: { retryAt: number; facts?: number } = { retryAt: 0 }) {
  return (cursor: string | null, dependencies: MarketDataDependencies): Promise<PageOutcome<ActivityRow>> =>
    guarded(async () => {
      const request = { cursor, limit: "50", walletLabels: true };
      // Until the probe interval passes, start from the richest set the relay last accepted.
      let index = now() >= fees.retryAt ? 0 : fees.facts ?? OPTIONAL_FACTS.length - 1;
      let read = await readClassifiedActivity(launchId, { ...request, ...OPTIONAL_FACTS[index] }, dependencies);
      while (index < OPTIONAL_FACTS.length - 1 && read.status !== "unavailable" && read.data.kind === "refused" && read.data.error.code === "invalid_parameter") {
        // The flags are optional on older relays. Only a successful retry proves the rest of the query was valid.
        index += 1;
        read = await readClassifiedActivity(launchId, { ...request, ...OPTIONAL_FACTS[index] }, dependencies);
        if (read.status !== "unavailable" && read.data.kind !== "refused") Object.assign(fees, { retryAt: now() + FEE_PROBE_INTERVAL_MS, facts: index });
      }
      const result = outcome(read, (page) => ({ rows: page.activity, next: page.nextCursor }));
      const feeRetryMs = fees.retryAt - now();
      const feesMissing = !("tradeFees" in OPTIONAL_FACTS[fees.facts ?? 0]);
      return result.kind === "rows" && feeRetryMs > 0 && feesMissing ? { ...result, feeRetryMs } : result;
    });
}

/** The classified activity page after `cursor` (the newest when null). */
export function readActivityPage(launchId: string, cursor: string | null, dependencies: MarketDataDependencies, fees?: { retryAt: number; facts?: number }) {
  return createActivityReader(launchId, Date.now, fees)(cursor, dependencies);
}

/** The curve summary's windowed flow. */
export async function readFlow(launchId: string, dependencies: MarketDataDependencies): Promise<FlowOutcome> {
  return guarded(async () => {
    const read = await readCurveFlow(launchId, dependencies);
    if (read.status === "unavailable") return { kind: "failed", reason: read.provenance.reason ?? "unavailable" } as const;
    if (read.data.kind === "refused") return { kind: "failed", reason: read.data.error.code } as const;
    return { kind: "flow", flow: read.data.value, provenance: read.provenance, lagging: read.status === "stale" } as const;
  });
}
