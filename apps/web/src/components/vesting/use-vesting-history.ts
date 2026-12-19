"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { walletVestingHistorySchema } from "@blast/core/modules/vesting/responses.ts";
import type { VestingHistoryView } from "#web/components/blast-ui/blocks/profile/VestingHistoryList.tsx";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useHistoryNames } from "./use-vesting-names.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";

/** The signer's vesting events, newest first, a page at a time, as the History list reads them. */
export function useVestingHistory(wallet: string): VestingHistoryView {
  const viewer = useSocialViewer();
  const history = useInfiniteQuery({
    queryKey: ["blast", "me", "vesting", "history", wallet],
    enabled: viewer.signedIn && !viewer.sessionPending,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const body = unwrapApiResult(await callSocialApi(
        { getAccessToken: viewer.getAccessToken ?? (async () => null), signal },
        "/api/social/me/vesting/history" + (pageParam ? "?cursor=" + encodeURIComponent(pageParam) : ""),
        { method: "GET" },
        walletVestingHistorySchema,
      ));
      if (body.wallet !== wallet) throw new Error("Schedule wallet changed");
      return body;
    },
    getNextPageParam: (last) => last.next,
    staleTime: 30_000,
  }, useAppQueryClient());
  const events = history.data?.pages.flatMap((page) => page.events) ?? null;
  const { name, observe } = useHistoryNames(events ?? [], wallet);
  return {
    events,
    name,
    observe,
    failed: !history.data && history.isError,
    retry: () => void history.refetch(),
    more: history.hasNextPage ? {
      loading: history.isFetching,
      failed: history.isFetchNextPageError,
      message: history.isFetchNextPageError ? publicErrorMessage(history.error, "More vesting history unavailable.") : null,
      load: () => void history.fetchNextPage(),
    } : null,
  };
}
