import { queryOptions } from "@tanstack/react-query";
import type { DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { bondingCatalogPath } from "#web/lib/bonding-catalog.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { parseDiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";

export function pageOf(answer: DiscoveryResponse | undefined) {
  const section = answer?.section;
  return section && (section.state === "available" || section.state === "stale")
    ? section.data
    : null;
}

async function fetchBondingCatalog(path: string, signal?: AbortSignal) {
  const response = await gatedFetch(path, {
    signal,
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Bonding curves could not load.");
  const answer = parseDiscoveryResponse(await response.json());
  if (answer.section.state === "unavailable")
    throw new Error("Bonding curves could not load.");
  return answer;
}

/** Every legacy pool is in the first Graduated answer, even when its launch rows are filtered out. */
export function legacyCoinMarketQuery() {
  return queryOptions({
    queryKey: ["blast", "public", "legacy-coin-market"],
    queryFn: async ({ signal }) => {
      const { legacyMarket, legacyFdvUsd } = await fetchBondingCatalog(bondingCatalogPath("graduated", "newest", "", null), signal);
      return { legacyMarket, legacyFdvUsd };
    },
    retry: false,
    staleTime: 15_000,
  });
}
