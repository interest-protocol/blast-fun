import { createHash } from "node:crypto";
import { z } from "zod";
import { promotedOrder } from "@blast/core/modules/social/contracts/promotions.ts";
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

// Only compute a change for qualifying rows when starting a traversal. A missing
// comparison goes into the volume tail, behind even a measured loss.
export function trendingRows<T extends Rankable>(rows: readonly T[], change?: (row: T) => number | null): T[] {
  const volume = homeOrder("trending");
  if (!change) return [...rows].sort(volume);
  return rows.map(row => {
    const gain = row.inputs.volume > 1_000 ? change(row) : null;
    return { row, gain: gain !== null && Number.isFinite(gain) ? gain : -Infinity };
  }).sort((a, b) => a.gain === b.gain ? volume(a.row, b.row) : b.gain - a.gain)
    .map(({ row }) => row);
}

export function createTrendingPages(shared?: SharedPublicRead, now = Date.now) {
  const local = createReadCache<Snapshot>(TTL, 160, now);
  return async function trendingPage<T extends Rankable>(
    candidates: readonly T[], query: DiscoverQuery, baseKey: string, cursor: ReturnType<typeof trendingPosition>,
    change24hBps: (row: T) => number | null = () => null,
    /** The coins with a paid spot, earliest payer first. Seated once, when a traversal starts, so its later pages agree. */
    paid: readonly string[] = [],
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
      const ids = promotedOrder(trendingRows(candidates, query.dailyGainers ? change24hBps : undefined).map(row => row.coinType), paid, id => id);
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
    return { page: rows, start, nextCursor, total, ranked: snapshot.ranked, pageNumber: cursor ? 1 : page, pages: Math.max(1, Math.ceil(total / limit)) };
  };
}
