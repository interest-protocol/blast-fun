import { presaleDetailBodySchema, socialPresaleListPageSchema, socialPresaleViewerResponseSchema } from "@blast/core/web/contracts/presale-schemas.ts";
import { queryOptions } from "@tanstack/react-query";
import { PUBLIC_STALE_MS, QueryTransientError, VIEWER_STALE_MS, unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys, sortedIds } from "#web/lib/query/keys.ts";
import { PRESALE_COMMIT_FIELDS_HEADER, PRESALE_LIST_SORTS, SOCIAL_PRESALE_VIEWER_PATH, socialPresaleListPath, socialPresalePath, type PresaleListStatus, type SocialPresaleListPage, type SocialPresaleViewerRequest } from "@blast/core/web/contracts/presales.ts";
import { fetchAllowlistLeaf } from "./commit/commit-client";
import { withLandedBuys } from "./landed-buys.ts";
import { publicJson } from "./public-json.ts";
import { callSocialApi, type SocialResponseBody } from "./social-api.ts";
import type { AccessTokenSource } from "./social-fetch";
import { readVisiblePage, withoutTestPresalePage } from "#web/lib/test-launches.ts";

/** A presale list page (`GET /api/social/presales?status=&sort=&limit=`); `null` (any failure) throws so it is retried. */
export function presaleListQuery(query: Readonly<{ status: PresaleListStatus; sort?: string; limit?: number; cursor?: string | null }>) {
  const full = { status: query.status, sort: query.sort ?? PRESALE_LIST_SORTS[query.status][0], limit: query.limit, cursor: query.cursor ?? null };
  return queryOptions({
    queryKey: queryKeys.presales.list(socialPresaleListPath(full)),
    queryFn: async () => {
      const read = (cursor: string | null) => readPresaleJson<SocialPresaleListPage>(socialPresaleListPath({ ...full, cursor }), "The presale list", socialPresaleListPageSchema);
      return readVisiblePage(full.cursor, read, withoutTestPresalePage, (page) => page.presales.length, (page) => page.next_cursor);
    },
    staleTime: PUBLIC_STALE_MS,
  });
}

/**
 * `GET /api/social/presales/{id}`, the sale's public read, as the body came
 * (a record). Blast mode's panel, the timeline's team unlock and the
 * celebration each read their own part of it, so one request serves all
 * three; each validates what it draws.
 */
export function fetchPresaleDetailBody(presaleId: string): Promise<Record<string, unknown>> {
  return readPresaleJson(socialPresalePath(presaleId), "The sale", presaleDetailBodySchema);
}

function readPresaleJson<Body>(path: string, what: string, contract: SocialResponseBody<Body>) {
  return publicJson(path, what, contract, {
    networkError: () => new QueryTransientError(`${what} did not answer.`),
  });
}

export function presaleDetailQuery(presaleId: string) {
  return queryOptions({
    queryKey: queryKeys.presales.detail(presaleId),
    queryFn: () => fetchPresaleDetailBody(presaleId),
    staleTime: PUBLIC_STALE_MS,
  });
}

/**
 * `GET /api/presale/presales/{id}/proof?wallet=`: one wallet's allowlist leaf,
 * shared by the upcoming sale's Blast box and the commit flow. A leaf holds for
 * the session (a sale's root never changes once bound); "not on the list"
 * (`not_eligible`, which a lagging node also answers for a just-published sale)
 * for a minute; any other answer is asked again by the next reader.
 */
export function allowlistLeafQuery(getAccessToken: AccessTokenSource, presaleId: string, wallet: string) {
  return queryOptions({
    queryKey: queryKeys.me.allowlistLeaf(presaleId, wallet),
    queryFn: ({ signal }) => fetchAllowlistLeaf({ getAccessToken, signal }, presaleId, wallet),
    staleTime: (query) => (query.state.data?.status === "ok" ? Infinity : query.state.data?.status === "refused" && query.state.data.code === "not_eligible" ? 60_000 : 0),
    retry: false,
  });
}

/**
 * `POST /api/social/presales/viewer` `{ presale_ids }`: the viewer's own view
 * of these sales (followed backers, own commitment). The ids are sorted into
 * the key, so any order shares one read; at most 50 (the route's bound).
 */
export function presaleViewerQuery(getAccessToken: AccessTokenSource, presaleIds: readonly string[]) {
  return presaleViewerRequestQuery(getAccessToken, { presale_ids: presaleIds });
}

/** The same read for any of its requests: by ids, by list status (the "Following" sort), or the viewer's own (`mine`). */
export function presaleViewerRequestQuery(getAccessToken: AccessTokenSource, request: SocialPresaleViewerRequest) {
  const body: SocialPresaleViewerRequest = "presale_ids" in request ? { presale_ids: sortedIds(request.presale_ids).slice(0, 50) } : request;
  const queryKey =
    "presale_ids" in body
      ? queryKeys.me.presaleViewer(body.presale_ids)
      : ([...queryKeys.me.presaleViewerAll, "mine" in body ? "mine" : `status:${body.status}`] as const);
  return queryOptions({
    queryKey,
    queryFn: async ({ client }) => withLandedBuys(client, unwrapApiResult(await callSocialApi({ getAccessToken }, SOCIAL_PRESALE_VIEWER_PATH, {
      method: "POST",
      body,
      ...("presale_ids" in body ? { headers: { [PRESALE_COMMIT_FIELDS_HEADER]: "1" } } : {}),
    }, socialPresaleViewerResponseSchema))),
    staleTime: VIEWER_STALE_MS,
  });
}
