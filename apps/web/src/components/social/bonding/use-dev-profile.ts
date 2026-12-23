import { useQuery } from "@tanstack/react-query";

import { traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { loadTraderProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The server refuses a moment after its own clock, so a device whose clock runs a little fast still gets an answer. */
const CLOCK_MARGIN_MS = 5 * 60_000;

/** How often an open page asks again, so a dev who goes private, unlinks or links while it is open changes on it too. */
const REFRESH_MS = 5 * 60_000;

/**
 * The Blast profile of a coin's dev as it stands now, whether they linked the wallet before or
 * after the launch (product ruling, 2026-12-23). Only the dev is named this way. A trade, a post or a holder keeps the
 * naming rule at its own time (`read-model/naming.ts`), and a private account stays unnamed here too.
 * Undefined while the first read is on its way; null when nobody is named. A later read that fails keeps the last answer.
 */
export function useDevProfile(address: string | null) {
  const { data, isError } = useQuery({
    queryKey: ["coin-dev-profile", address],
    enabled: address !== null,
    queryFn: async ({ signal }) => {
      if (address === null) return null;
      const dev = { address, timestampMs: Date.now() - CLOCK_MARGIN_MS };
      const profiles = await loadTraderProfiles([dev], AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
      return profiles[traderProfileKey(dev)] ?? null;
    },
    staleTime: 60_000,
    refetchInterval: REFRESH_MS,
    retry: false,
  }, useAppQueryClient());
  return isError && data === undefined ? null : data;
}
