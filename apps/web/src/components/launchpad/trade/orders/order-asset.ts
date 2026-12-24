import { useQuery } from "@tanstack/react-query";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readQuoteAsset } from "../quote-asset.ts";

export function assetQuery(type: string) {
  return {
    queryKey: ["order-asset", type],
    queryFn: () => readQuoteAsset(createMainnetClient(), type),
    staleTime: Infinity, retry: false,
  } as const;
}

export function useAsset(type: string, enabled = true) {
  return useQuery({ ...assetQuery(type), enabled }, useAppQueryClient());
}
