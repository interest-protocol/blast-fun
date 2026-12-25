"use client";

import { useInfiniteQuery, useQuery, type InfiniteData, type UseInfiniteQueryResult } from "@tanstack/react-query";
import type { CreatorInbox } from "@blast/core/web/contracts/creator-claims.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useSocialViewer } from "../SignInGate";
import { walletIdentityScope } from "../queries";
import type { PendingCreatorClaim } from "#web/modules/launchpad-contract/browser-rewards.ts";
import type { WalletPages } from "../launch-rewards/use-wallet-pages.ts";
import { fetchCreatorInbox, peekCreatorCommitment } from "./creator-caps-client";

const noToken = async () => null;

type RightsList = Readonly<{ state: WalletPages<Pick<PendingCreatorClaim, "launchId" | "coin" | "iconUrl" | "symbol">>; retry: () => void; refresh: () => void; more: () => void }>;

/** Whether the account's creator commitment (LP-16) is known yet, for its pending creator claims. */
export type CreatorAccountRead =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "ready"; commitment: string | null; assigned?: RightsList }>
  | Readonly<{ status: "failed"; retry: () => void }>;

function refreshingOnOpen(query: { isFetching: boolean; isFetchedAfterMount: boolean }) {
  return query.isFetching && !query.isFetchedAfterMount;
}

/** Discovery is shared across the shell, Notifications and Claims. Only X candidates need provider work. */
export function useCreatorInbox(accountId: string | null, enabled: boolean, foreground: boolean): CreatorAccountRead & { checkingOnOpen?: boolean } {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const session = walletIdentityScope(viewer);
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const active = enabled && !!accountId && viewer.signedIn && !viewer.sessionPending;
  const options = { staleTime: foreground ? 0 : 300_000, refetchOnWindowFocus: true, retry: false } as const;
  const peek = useQuery({
    ...options,
    queryKey: queryKeys.me.creatorNotices(accountId, session, "peek"),
    enabled: active,
    queryFn: async ({ signal }) => unwrapApiResult(await peekCreatorCommitment({ getAccessToken, signal })),
  }, client);
  const check = active && peek.isSuccess && peek.data.check_assignments;
  const query = useInfiniteQuery({
    ...options,
    queryKey: queryKeys.me.creatorNotices(accountId, session, "inbox"),
    enabled: check,
    initialPageParam: null as string | null,
    queryFn: async ({ signal, pageParam }): Promise<CreatorInbox> =>
      unwrapApiResult(await fetchCreatorInbox({ getAccessToken, signal }, pageParam)),
    getNextPageParam: (last: CreatorInbox) => last.next,
  }, client);
  if (!active || peek.isPending) return { status: "loading" };
  if (peek.isError) return { status: "failed", retry: () => void peek.refetch() };
  const commitment = peek.data.account_commitment;
  const checkingOnOpen = refreshingOnOpen(peek) || (check && refreshingOnOpen(query));
  if (!check) return { status: "ready", commitment, checkingOnOpen };
  return { ...assignedClaims(commitment, query), checkingOnOpen };
}

function assignedClaims(commitment: string | null, query: UseInfiniteQueryResult<InfiniteData<CreatorInbox>>): CreatorAccountRead {
  const refresh = () => void query.refetch({ cancelRefetch: false });
  const failed = query.isError && !query.isFetchNextPageError;
  const pages = failed ? [] : query.data?.pages ?? [];
  return {
    status: "ready", commitment,
    assigned: {
      state: {
        status: failed ? "error" : query.isPending ? "loading" : "ready",
        rows: pages.flatMap(page => page.assigned), next: pages.at(-1)?.next ?? null,
        loadingMore: query.isFetchingNextPage, failed: query.isError ? "unreachable" : null,
      },
      more: () => { if (query.hasNextPage && !query.isFetching) void query.fetchNextPage(); },
      refresh, retry: refresh,
    },
  };
}
