import { useQuery } from "@tanstack/react-query";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readQuoteAsset } from "../quote-asset.ts";

/** Ours: a node that takes longer has no answer, so a tile that waits for a logo gets its letter. As long as the orders' own read. */
const ANSWER_MS = 10_000;

export function assetQuery(type: string) {
  return {
    queryKey: ["order-asset", type],
    queryFn: () => readQuoteAsset(createMainnetClient(), type, AbortSignal.timeout(ANSWER_MS)),
    staleTime: Infinity, retry: false,
  } as const;
}

export function useAsset(type: string, enabled = true) {
  return useQuery({ ...assetQuery(type), enabled }, useAppQueryClient());
}
