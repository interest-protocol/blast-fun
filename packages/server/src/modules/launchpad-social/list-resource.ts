import { publicJson } from "@blast/core/lib/http-errors.ts";
import { parseLaunchId } from "@blast/core/lib/launchpad/launch-id.ts";
import { CursorError } from "@blast/core/modules/launchpad-contract/cursor.ts";
import type { RoutedRead } from "@blast/core/modules/launchpad-contract/read.ts";
import { sectionFromRead } from "@blast/core/modules/launchpad-contract/section.ts";
import { UNAVAILABLE_RETRY_AFTER_SECONDS } from "@blast/core/modules/database/availability.ts";
import { replicaPooledUrl } from "@blast/core/modules/database/topology.ts";
import type { ChainJoinDependencies } from "@blast/server/modules/read-routing/chain-join.ts";
import {
  PRIVATE_NO_STORE,
  withCachePolicy,
} from "@blast/server/modules/read-routing/cache-policy.ts";
import type {
  ThesisListPage,
  ThesisListResponse,
} from "@blast/core/modules/launchpad-social/list-contract.ts";
import {
  listLaunchTheses,
  type ThesisPage,
} from "@blast/server/modules/launchpad-social/reads.ts";

/**
 * `GET /api/launchpad/theses?launchId=&cursor=&limit=&authors=1`: one page of a
 * canonical launch's public posts (`listLaunchTheses`), newest first post
 * first, as one section. Hidden and superseded records and launches the
 * chain views do not list give nothing. Social records make the answer
 * private: it is never cached publicly. With `authors=1` each post also names its
 * author (`readThesisAuthors`): a public profile, else the wallet that wrote it.
 */

/** Where the page comes from: `listLaunchTheses` as production routes it. */
export type ThesisListSource = (
  launchId: string,
  request: Readonly<{ limit: string | null; cursor: string | null; authors?: boolean }>,
) => Promise<RoutedRead<ThesisPage>>;

/** The database read; null when the read replica is not configured. */
export function databaseThesisSource(
  dependencies?: ChainJoinDependencies,
): ThesisListSource | null {
  if (!dependencies) {
    try {
      replicaPooledUrl();
    } catch {
      return null;
    }
  }
  return (launchId, request) =>
    listLaunchTheses(launchId, request, dependencies, undefined, { authors: request.authors === true });
}

const KEYS = ["launchId", "cursor", "limit", "authors"];

function refuse(code: string, message: string): Response {
  return publicJson(
    { error: { code, message } },
    { status: 400, headers: { "Cache-Control": PRIVATE_NO_STORE } },
  );
}

/** Why the query is refused before any read: a key repeated or not in the list, or a bad `authors`. */
function queryProblem(params: URLSearchParams): string | null {
  const keys = [...params.keys()];
  if (keys.length !== new Set(keys).size || keys.some((key) => !KEYS.includes(key)))
    return "The list takes launchId, and optionally cursor, limit and authors, once each.";
  const authors = params.get("authors");
  return authors === null || authors === "1" ? null : "authors must be 1 when given.";
}

export async function handleThesisListRequest(
  request: Request,
  source: ThesisListSource | null,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const problem = queryProblem(params);
  if (problem) return refuse("LAUNCHPAD_QUERY_INVALID", problem);
  const authors = params.get("authors") === "1";
  const launchId = parseLaunchId(params.get("launchId") ?? "");
  if (!launchId)
    return refuse(
      "LAUNCHPAD_QUERY_INVALID",
      "launchId must be a canonical launch ID.",
    );

  let body: ThesisListResponse;
  if (source === null) {
    body = {
      launchId,
      theses: { state: "unavailable", reason: "unconfigured" },
    };
  } else {
    let read: RoutedRead<ThesisPage>;
    try {
      read = await source(launchId, {
        limit: params.get("limit"),
        cursor: params.get("cursor"),
        ...(authors ? { authors: true } : {}),
      });
    } catch (error) {
      if (error instanceof CursorError)
        return refuse(error.code, error.message);
      throw error;
    }
    const page: RoutedRead<ThesisListPage> =
      read.status === "unavailable"
        ? read
        : {
            ...read,
            data: { items: read.data.theses, nextCursor: read.data.nextCursor },
          };
    body = {
      launchId,
      theses: sectionFromRead(page, (data) => data.items.length === 0),
    };
  }
  const response =
    body.theses.state === "unavailable"
      ? publicJson(body, {
          status: 503,
          headers: { "Retry-After": String(UNAVAILABLE_RETRY_AFTER_SECONDS) },
        })
      : publicJson(body);
  return withCachePolicy(request, "social", response);
}
