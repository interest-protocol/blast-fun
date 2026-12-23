import { useQuery } from "@tanstack/react-query";

import { traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { loadTraderProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** The server refuses a moment after its own clock, so a device whose clock runs a little fast still gets an answer. */
const CLOCK_MARGIN_MS = 5 * 60_000;

/** How often an open page asks again, so a dev who goes private, unlinks or links while it is open changes on it too. */
const REFRESH_MS = 5 * 60_000;
/** The same after a failed read, which names nobody. */
const RETRY_MS = 60_000;

/**
 * The Blast profile of a coin's dev as it stands now, whether they linked the wallet before or
 * after the launch (product ruling, 2026-12-23). Only the dev is named this way. A trade, a post or a holder keeps the
 * naming rule at its own time (`read-model/naming.ts`), and a private account stays unnamed here too. So does the
 * launcher of a coin without a dev, who is not its dev: pass the launch time as `at`, or null when it is not known.
 * Undefined while the read is on its way; null when nobody is named, when the read failed, or when nothing can be asked.
 */
export function useDevProfile(address: string | null, at: "now" | number | null = "now") {
  const known = address !== null && at !== null;
  const { data, isError } = useQuery({
    queryKey: ["coin-dev-profile", address, at],
    enabled: known,
    queryFn: async ({ signal }) => {
      if (!known) return null;
      const dev = { address, timestampMs: at === "now" ? Date.now() - CLOCK_MARGIN_MS : at };
      const profiles = await loadTraderProfiles([dev], AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
      return profiles[traderProfileKey(dev)] ?? null;
    },
    // Only the parts of one page share an answer: the next page asks for itself.
    staleTime: 10_000,
    refetchInterval: (query) => query.state.status === "error" ? RETRY_MS : REFRESH_MS,
    retry: false,
  }, useAppQueryClient());
  return !known || isError ? null : data;
}
