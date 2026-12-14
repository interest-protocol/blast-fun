import { parseCurveFlow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { parseLaunchSummary } from "@blast/core/modules/launchpad-contract/discovery.ts";
import { deploymentMismatch, parseInfraProvenance, type ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { WORKLOAD_ROUTES } from "@blast/core/modules/read-routing/resources.ts";
import { atCheckpoint, BROWSER_V1_ORIGIN } from "./blast-infra-browser";

type Reader = "flow" | "figures";

// The two recovery timers jitter independently over one second. Keep just the last public
// snapshot for the other reader, never for a retry by the same reader or a manual refresh.
type Handoff = {
  key: string;
  reader: Reader;
  snapshot?: { received: number; lifetime: Promise<number>; response: Response };
};
let recent: Handoff | undefined;

async function lifetime(response: Response, launch: string, expected: ExpectedDeployment, at: number) {
  try {
    const body = await response.clone().json() as { pool: unknown; provenance: unknown };
    const proof = parseInfraProvenance(body.provenance);
    if (deploymentMismatch(proof, expected) || proof.checkpoint === null || proof.checkpoint < at || proof.lagMs === null) return 0;
    if (parseLaunchSummary(body.pool).launchId !== launch) return 0;
    parseCurveFlow(launch, body);
    return Math.min(1_000, WORKLOAD_ROUTES.market.maxLagMs - proof.lagMs);
  } catch {
    // Each reader still handles its own contract failure through readV1.
    return 0;
  }
}

export function curveAtCheckpoint(dependencies: MarketDataDependencies, at: number | null, launch: string, reader: Reader): MarketDataDependencies {
  const hinted = atCheckpoint(dependencies, at);
  const { expected, now } = dependencies;
  if (at === null || !expected || typeof window === "undefined") return hinted;
  const path = `${BROWSER_V1_ORIGIN}/v1/pools/blast_curve/${launch}`;
  const key = JSON.stringify([launch, at, expected.network, expected.deployment]);
  const fetchCurve = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== path) return hinted.fetch(input, init);
    const previous = recent;
    recent = undefined;
    if (previous?.key === key && previous.reader !== reader) {
      // A simultaneous pair already shares the network read through atCheckpoint.
      // Consume the slot now so neither caller can leave a copy for a later retry.
      if (!previous.snapshot) return hinted.fetch(input, init);
      const snapshot = previous.snapshot;
      const ms = await snapshot.lifetime;
      const age = now() - snapshot.received;
      if (age >= 0 && age < ms) return snapshot.response;
    }
    const slot: Handoff = { key, reader };
    recent = slot;
    try {
      const response = await hinted.fetch(input, init);
      if (slot === recent && response.status === 200) {
        slot.snapshot = { received: now(), lifetime: lifetime(response, launch, expected, at), response: response.clone() };
      }
      return response;
    } finally {
      if (slot === recent && !slot.snapshot) recent = undefined;
    }
  };
  return { ...hinted, fetch: fetchCurve as typeof fetch };
}
