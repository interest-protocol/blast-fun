"use client";

import { useQuery } from "@tanstack/react-query";

import { WEEK_TRADERS_PATH, weekTradersSchema, type WeekTraders } from "@blast/core/modules/social/contracts/week-traders.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useSocialViewer } from "../../SignInGate.tsx";
import { callSocialApi } from "../../social-api.ts";
import { useViewerScope } from "../../theses/use-theses.ts";

/** The server works the week's profits out every quarter of an hour. */
const WEEK_TRADERS_MS = 15 * 60_000;
const signedOut = async () => null;

/** Who made the most in the last seven days, of who shares it with this viewer, signed in or not. */
export function useWeekTraders(on: boolean) {
  const { getAccessToken = signedOut, sessionPending } = useSocialViewer();
  return useQuery({
    queryKey: queryKeys.me.home.weekTraders(useViewerScope()),
    queryFn: async ({ signal }) => unwrapApiResult(await callSocialApi<WeekTraders>({ getAccessToken, signal }, WEEK_TRADERS_PATH, { method: "GET" }, weekTradersSchema)),
    enabled: on && !sessionPending,
    staleTime: WEEK_TRADERS_MS,
    refetchInterval: WEEK_TRADERS_MS,
  }, useAppQueryClient());
}
