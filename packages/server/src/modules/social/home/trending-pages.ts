import { createHash } from "node:crypto";
import { z } from "zod";
import { createReadCache, type SharedPublicRead } from "../read-cache.ts";
import { decodeCursor, encodeCursor, invalidCursor } from "./codec.ts";
import { homeOrder, hasSortData, type DiscoverQuery, type Rankable } from "./rank.ts";

// Keep only public identities and the ranked count. Prices, activity and eligibility
// still come from the current read. A new traversal picks up the latest order.
const TTL = 5 * 60_000;
const TAG = "trending-v1";
const position = z.tuple([z.string().regex(/^[\w-]{43}$/), z.number().int().positive()]);
type Snapshot = Readonly<{ ids: readonly string[]; ranked: number; created: number }>;

export function trendingPosition(cursor: string | null) {
  if (!cursor?.startsWith("t.")) return null; // Existing Discover keysets remain readable.
  const parsed = position.safeParse(decodeCursor(TAG, cursor.slice(2)));
  if (!parsed.success) throw invalidCursor();
  return parsed.data;
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url");

export function createTrendingPages(shared?: SharedPublicRead, now = Date.now) {
  const local = createReadCache<Snapshot>(TTL, 160, now);
  return async function trendingPage<T extends Rankable>(
    candidates: readonly T[], query: DiscoverQuery, baseKey: string, cursor: ReturnType<typeof trendingPosition>,
  ) {
    const { limit, page } = query;
    const start = cursor ? cursor[1] : (page - 1) * limit;
    const scope = digest([baseKey, { ...query, limit: undefined, page: undefined, cursor: undefined, ranked: undefined }]);
    const read = (id: string, initial?: Snapshot) => local.read(scope + id, async (readAt) => {
      const load = async () => {
        if (!initial) throw invalidCursor(); // Expired or from another query. Restart on page one.
        return initial;
      };
      const snapshot = shared ? await shared(`home.trending:${scope}:${id}`, load, TTL, value => value.created) : await load();
      readAt(snapshot.created);
      return snapshot;
    });

    let id: string;
    let snapshot: Snapshot;
    if (cursor) {
      id = cursor[0];
      snapshot = await read(id);
      if (start >= snapshot.ids.length) throw invalidCursor();
    } else {
      const ids = [...candidates].sort(homeOrder("trending")).map(row => row.coinType);
      const ranked = candidates.filter(row => hasSortData("trending", row)).length;
      const created = now();
      // A fresh time bucket prevents handing out an almost-expired snapshot on a quiet market.
      id = digest([scope, Math.floor(created / 60_000), ids, ranked]);
      snapshot = { ids, ranked, created };
      if (ids.length > start + limit) await read(id, snapshot);
    }

    const current = new Map(candidates.map(row => [row.coinType, row]));
    const rows: T[] = [];
    let nextCursor = null;
    for (let i = start; i < snapshot.ids.length; i++) {
      const row = current.get(snapshot.ids[i]!);
      if (!row) continue; // Removed or no longer eligible. Fill the page from further down.
      if (rows.length === limit) {
        nextCursor = "t." + encodeCursor(TAG, [id, i]);
        break;
      }
      rows.push(row);
    }
    const total = snapshot.ids.length;
    return { page: rows, nextCursor, total, ranked: snapshot.ranked, pageNumber: cursor ? 1 : page, pages: Math.max(1, Math.ceil(total / limit)) };
  };
}
