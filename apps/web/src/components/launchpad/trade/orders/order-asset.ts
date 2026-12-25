import { RpcError } from "@mysten/sui/grpc";
import { useQuery } from "@tanstack/react-query";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { recheckFailed } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readQuoteAsset } from "../quote-asset.ts";

/** Ours: a node that takes longer has no answer yet, so a tile that waits for a logo gets its letter. As long as the orders' own read. */
const ANSWER_MS = 10_000;

/** The node's own answer: the client's `core.getCoinMetadata` hides a failure as "no metadata", and only a failure is asked again. */
async function nodeMetadata(coinType: string) {
  const { response } = await createMainnetClient().stateService.getCoinInfo({ coinType }, { abort: AbortSignal.timeout(ANSWER_MS) });
  return response.metadata;
}

/** The failures that may pass: the time limit, the network, a busy or broken node. The list the Sui client's own streams repeat by (`retryReason`), which it does not export. */
const PASSING: ReadonlySet<string> = new Set([
  "UNAVAILABLE", "DEADLINE_EXCEEDED", "RESOURCE_EXHAUSTED", "UNKNOWN", "INTERNAL", "ABORTED", "CANCELLED", "DATA_LOSS",
]);
const mayPass = (error: unknown) => error instanceof RpcError && PASSING.has(error.code);

export function assetQuery(type: string) {
  return {
    queryKey: ["order-asset", type],
    queryFn: () => readQuoteAsset(type, nodeMetadata),
    staleTime: Infinity, retry: false,
    // A node that was slow or away brings the amounts and the logo later.
    refetchInterval: (query: Parameters<typeof recheckFailed>[0]) => recheckFailed(query, mayPass),
  } as const;
}

export function useAsset(type: string, enabled = true) {
  return useQuery({ ...assetQuery(type), enabled }, useAppQueryClient());
}

type AssetRead = Readonly<{ isLoading: boolean; isFetched: boolean }>;

/** On its first read. TanStack calls a read that failed "loading" again each time it is repeated, and a letter would come and go with it. */
export function isFirstRead({ isLoading, isFetched }: AssetRead): boolean {
  return isLoading && !isFetched;
}
