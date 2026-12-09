"use client";

import { useEffect, useState } from "react";
import type { BondingLiveView, DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { tabMarketStream, type MarketStreamState } from "../market-stream-hub.ts";

export function useLiveDiscovery(enabled: boolean) {
  const [pages, setPages] = useState<Partial<Record<BondingLiveView, DiscoveryResponse>>>({});
  const [state, setState] = useState<MarketStreamState>("connecting");
  useEffect(() => {
    if (!enabled) return;
    const subscription = tabMarketStream()?.subscribe({
      pools: [],
      expected: null,
      discovery: true,
      listener: {
        state: setState,
        discovery: (page) => {
          // The hub signals recovery separately. Keep the last usable page while HTTP catches up.
          if (page.section.state === "unavailable") return;
          const view = page.view as BondingLiveView;
          setPages((previous) => (previous[view]?.section.provenance?.checkpoint ?? -1) > (page.section.provenance?.checkpoint ?? -1)
            ? previous
            : { ...previous, [view]: page });
        },
      },
    });
    return () => subscription?.stop();
  }, [enabled]);
  return { pages, live: enabled && state === "live" };
}

/** Keep the authoritative live order and token and carry forward coin marks from the cached page. */
export function liveDiscoveryPage(streamed: DiscoveryResponse | undefined, cached: DiscoveryResponse | undefined) {
  if (!streamed || streamed.section.state === "unavailable" || (streamed.section.provenance?.checkpoint ?? -1) < (cached?.section.provenance?.checkpoint ?? -1)) return cached;
  if (streamed.section.state !== "available" || (cached?.section.state !== "available" && cached?.section.state !== "stale")) return streamed;
  const postQuantum = new Map(cached.section.data.rows.filter((row) => row.postQuantum).map((row) => [row.launchId, row.postQuantum]));
  const verified = new Set(cached.section.data.rows.filter((row) => row.verifiedTeam).map((row) => row.launchId));
  if (!verified.size && !postQuantum.size) return streamed;
  return { ...streamed, section: { ...streamed.section, data: {
    ...streamed.section.data,
    rows: streamed.section.data.rows.map((row) => ({
      ...row,
      ...(verified.has(row.launchId) ? { verifiedTeam: true as const } : {}),
      ...(postQuantum.get(row.launchId) ? { postQuantum: postQuantum.get(row.launchId) } : {}),
    })),
  } } };
}
