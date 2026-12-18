"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { readCoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/**
 * A coin's possibly linked holders for its page. One read (`/api/launchpad/market/coins/<coin>/links`,
 * cached a minute on the CDN and the origin) serves the Checks row, the Holders map and any map
 * button; it runs only while one of them is in view or open. The blocks that show it are in
 * `blast-ui/blocks/coin/LinkedWallets.tsx`.
 */

const LINKS_MS = 60_000;

export function useCoinLinks(coinType: string, expected: ExpectedDeployment | null, enabled: boolean): LinksRead {
  const dependencies = useMemo(() => browserMarketDependencies(expected), [expected]);
  const read = useQuery({
    enabled,
    queryKey: ["blast", "public", "coin-links", expected?.network ?? null, coinType] as const,
    queryFn: async () => {
      const answer = await readCoinLinks(coinType, dependencies);
      if (answer.status === "unavailable" || answer.data.kind !== "answer") throw new Error("Linked holders unavailable");
      return answer.data.value;
    },
    staleTime: LINKS_MS,
    retry: false,
    refetchInterval: (query) => (enabled ? pollInterval(LINKS_MS, query) : false),
  }, useAppQueryClient());
  return { links: read.data ?? null, updatedAt: read.dataUpdatedAt || null, pending: read.isPending && enabled, failed: read.isError, retry: () => void read.refetch() };
}

/** Whether `ref`'s element is on screen; reads wait for it. */
export function useInView<Element extends HTMLElement>(): [RefObject<Element | null>, boolean] {
  const ref = useRef<Element>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, visible];
}
