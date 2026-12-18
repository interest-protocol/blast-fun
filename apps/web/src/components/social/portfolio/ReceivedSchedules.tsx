import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useQuery } from "@tanstack/react-query";

import { walletVestingSchedulesSchema } from "@blast/core/modules/vesting/responses.ts";

import { callSocialApi } from "#web/components/social/social-api.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "../SignInGate.tsx";

/** The signer's vesting schedules: the Vesting page and the unlock reminders read them. */
export function useWalletSchedules(scope?: string, hasSchedule = true) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  return useQuery({
    queryKey: ["blast", "me", "vesting", scope],
    enabled: !!scope && hasSchedule && viewer.signedIn && !viewer.sessionPending,
    queryFn: async () => {
      const result = await callSocialApi(
        { getAccessToken: viewer.getAccessToken ?? (async () => null) },
        "/api/social/me/vesting",
        { method: "GET" },
        walletVestingSchedulesSchema,
      );
      const body = unwrapApiResult(result);
      if (body.wallet !== scope) throw new Error("Schedule wallet changed");
      return body;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: 120_000,
  }, client);
}
