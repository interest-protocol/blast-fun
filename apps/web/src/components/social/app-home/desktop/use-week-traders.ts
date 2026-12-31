"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { WEEK_TRADERS_PATH, weekTradersSchema, type WeekTraders } from "@blast/core/modules/social/contracts/week-traders.ts";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { recheckFailed, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useSocialViewer } from "../../SignInGate.tsx";
import { callSocialApi } from "../../social-api.ts";
import { useViewerScope } from "../../theses/use-theses.ts";

/**
 * How long a name beside its profit stands after the server last said it: whoever stops sharing leaves every open page by
 * then, also when the answer is late or fails. So it is asked again a little sooner, though the profits themselves are
 * worked out every quarter of an hour.
 */
const SURE_MS = 6 * 60_000;
const ASK_MS = 280_000;
const signedOut = async () => null;

/** Who made the most in the last seven days, of who shares it with this viewer, signed in or not. Null until it is known, or known no longer. */
export function useWeekTraders(on: boolean) {
  const { getAccessToken = signedOut, sessionPending } = useSocialViewer();
  const { data, dataUpdatedAt, isFetched } = useQuery({
    queryKey: queryKeys.me.home.weekTraders(useViewerScope()),
    queryFn: async ({ signal }) => unwrapApiResult(await callSocialApi<WeekTraders>({ getAccessToken, signal }, WEEK_TRADERS_PATH, { method: "GET" }, weekTradersSchema)),
    enabled: on && !sessionPending,
    staleTime: ASK_MS,
    refetchInterval: (query) => recheckFailed(query) || pollInterval(ASK_MS, query),
    // The questions rest while the tab is hidden.
    refetchOnWindowFocus: true,
  }, useAppQueryClient());
  const endsAtMs = data ? dataUpdatedAt + SURE_MS : null;
  // An answer kept from before the list was closed can have run out meanwhile: it is told by when the list opened again.
  const [openedAtMs] = useState(Date.now);
  const clock = useBoundaryClock(endsAtMs, Math.max(openedAtMs, dataUpdatedAt));
  const ended = endsAtMs !== null && clock >= endsAtMs;
  // Once a server without the list has said so, asking it again is no reason to draw the card.
  return !isFetched || ended ? null : data?.traders ?? [];
}
