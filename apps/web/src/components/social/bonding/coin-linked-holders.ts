"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type RefCallback } from "react";
import { readCoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import type { LinksRead } from "#web/components/blast-ui/blocks/coin/linked-holders.ts";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/**
 * A coin's possibly linked holders for its page. One read (`/api/launchpad/market/coins/<coin>/links`,
 * cached a minute on the CDN and the origin) serves the Checks row, the Holders map and any map
 * button; it runs only while one of them is in view or open. A caller passing `enabled: false`
 * (the verdict beside Buy) still sees that read: its answer, and whether it is in flight. The
 * blocks that show it are in `blast-ui/blocks/coin/LinkedWallets.tsx`.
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
  return { links: read.data ?? null, updatedAt: read.dataUpdatedAt || null, pending: read.isPending && (enabled || read.isFetching), failed: read.isError, retry: () => void read.refetch() };
}

/**
 * Whether the element given to the returned ref is on screen; reads wait for it. A callback ref, not
 * a ref object: the row mounts after the hook (the panel draws nothing until its figures load), and
 * an effect keyed on a ref object never sees that later element.
 */
export function useInView<Element extends HTMLElement>(): [RefCallback<Element>, boolean] {
  const [element, setElement] = useState<Element | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, visible];
}
