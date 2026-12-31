import { queryOptions } from "@tanstack/react-query";
import { HOME_HOLDERS_MAX, type HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

/** A listed coin's largest holders with the thesis each wrote on a trade. */
export const holderThesesQuery = (coinType: string) => queryOptions({
  queryKey: [...queryKeys.home.all, "holder-theses", coinType],
  queryFn: ({ signal }) => fetchCoinHolders(coinType, signal, { why: true, limit: HOME_HOLDERS_MAX }),
  staleTime: 30_000,
});

/** The holders who wrote a thesis on a trade. */
export const holderPosts = (holders: readonly HomeHolderPosition[]) => holders.filter(holder => holder.why && holder.why_entry_id);
