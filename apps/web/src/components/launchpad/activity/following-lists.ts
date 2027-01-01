"use client";

import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PadAmong } from "@blast/core/modules/launchpad-contract/pads.ts";
import { SOCIAL_ERROR_MESSAGES, type SocialErrorCode } from "@blast/core/modules/social/contracts/errors.ts";
import { FOLLOWING_PAD_PATHS } from "@blast/core/modules/social/contracts/following-pads.ts";
import { readerAnswered, whenReaderChanges } from "#web/components/social/page-reader.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { SocialAccountContext } from "#web/components/social/use-social-account.ts";
import { callSocialApi, type ApiResult } from "#web/components/social/social-api.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { refusesRoute } from "#web/lib/unknown-route.ts";
import { useInspection } from "./trade-view.ts";

const COIN_NOT_FOUND: SocialErrorCode = "coin_not_found", TOO_MANY: SocialErrorCode = "following_too_many";

/**
 * Whether a server has no list of one coin's followed people. The API may not know the route (`refusesRoute`).
 * The route itself says `not_found` where blast-infra lacks the list, and `coin_not_found` of a coin that isn't there.
 */
export function noSuchList(answer: ApiResult<unknown>): boolean {
  const code = answer.status === "refused" ? answer.code : null;
  return refusesRoute(code) || (answer.httpStatus === 404 && code !== COIN_NOT_FOUND);
}

/** The viewer follows more wallets than a list looks through. Asking again changes nothing, so the list says why instead. */
export class TooManyFollowed extends Error {}
export function followedFailure(answer: ApiResult<unknown>): Error {
  if (answer.httpStatus === 401) readerAnswered(false);
  return answer.status === "refused" && answer.code === TOO_MANY ? new TooManyFollowed(SOCIAL_ERROR_MESSAGES[TOO_MANY].replace(/\.$/, "")) : new Error("Could not load");
}

/**
 * Whose list of followed people it is. `key`, for the end of the list's own: null for everybody's list, else the account
 * and how many wallets it follows. A session tells no wallet sign-in from another, so without an account nothing is `known`,
 * and nothing is asked while it is on its way (`waits`).
 */
export function useFollowingReader(following: boolean): Readonly<{ key: string | null; known: boolean; waits: boolean }> {
  const { sessionIdentity } = useSocialViewer(), viewer = useContext(SocialAccountContext), id = viewer?.account?.account_id, followed = useInspection()?.audience.following.size ?? 0;
  return { key: following ? `${sessionIdentity ?? ""}:${id ?? ""}:${followed}` : null, known: !following || !!id, waits: following && viewer?.status === "loading" };
}

/** Its lists go with the reader, and when the server refuses their session. */
whenReaderChanges(client => void client.resetQueries({ predicate: ({ queryKey }) => (queryKey.includes("coin-people") || queryKey.includes("pad-trades")) && typeof queryKey.at(-1) === "string" }));

/** The least that each list is asked. An older blast-infra has the trades without `min_usd`, and refuses it with a 400. */
const LEAST: Readonly<Record<PadAmong, string>> = { trades: "limit=1&min_usd=1", holders: "limit=1", traders: "limit=1" };
const ANY = { safeParse: (data: unknown) => ({ success: true, data }) as const };
const NO_LIST_MS = 600_000, FAILED_MS = 60_000;

/**
 * Whether to offer the people the viewer follows as a choice in this list: they follow somebody, and the server has the
 * list. One question answers for every coin, and is asked again only of a server that said no. A question that failed is
 * no such answer: the choice stands, and the list says itself that it could not load.
 */
export function useFollowingList(list: PadAmong, launchId: string | null | undefined): boolean {
  const { getAccessToken } = useSocialViewer(), follows = !!useInspection()?.audience.following.size;
  const asks = follows && !!launchId && !!getAccessToken;
  const { data, isError } = useQuery({
    queryKey: [...queryKeys.home.all, "following-list", list],
    queryFn: async ({ signal }) => {
      const answer = await callSocialApi({ getAccessToken: getAccessToken!, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) },
        `${FOLLOWING_PAD_PATHS[list].replace(":launch_id", launchId!)}?${LEAST[list]}`, { method: "GET" }, ANY);
      if (noSuchList(answer) || answer.httpStatus === 400) return false;
      if (answer.status === "ok" || (answer.status === "refused" && (answer.code === COIN_NOT_FOUND || answer.code === TOO_MANY))) return true;
      throw new Error("Could not load");
    },
    enabled: asks, retry: false, gcTime: Infinity, staleTime: ({ state }) => state.data ? Infinity : NO_LIST_MS,
    refetchInterval: query => query.state.data ? false : pollInterval(query.state.error ? FAILED_MS : NO_LIST_MS, query),
  }, useAppQueryClient());
  return asks && (data ?? isError);
}
