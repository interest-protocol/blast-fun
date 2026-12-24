import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { httpError } from "#web/lib/query/client.ts";
import { parseThesisListResponse, type ThesisListPage } from "@blast/core/modules/launchpad-social/list-contract.ts";

/**
 * The theses written on a launch before coins had one thesis box: signed posts, read only
 * (`GET /api/launchpad/theses`). Every answer is private and current, so reads bypass the HTTP cache.
 */
type ReadOptions = Readonly<{ signal?: AbortSignal; fetcher?: typeof fetch; limit?: number }>;

function thesesUrl(launchId: string, cursor: string | null, limit?: number): string {
  const params = new URLSearchParams({ launchId });
  if (cursor !== null) params.set("cursor", cursor);
  if (limit !== undefined) params.set("limit", String(limit));
  // Each post names its author: a public profile to open, else the wallet to copy.
  params.set("authors", "1");
  return `/api/launchpad/theses?${params}`;
}

/** One page, newest first post first. Throws when the list is refused, unavailable or breaks its contract. */
export async function readLaunchTheses(launchId: string, cursor: string | null, { signal, fetcher = gatedFetch, limit }: ReadOptions = {}): Promise<ThesisListPage> {
  const response = await fetcher(thesesUrl(launchId, cursor, limit), {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) throw httpError(response.status, "Theses");
  const { theses } = parseThesisListResponse(await response.json(), launchId);
  switch (theses.state) {
    case "empty":
      return { items: [], nextCursor: null };
    case "available":
    case "stale":
      return theses.data;
    default:
      throw new Error("Theses unavailable");
  }
}
