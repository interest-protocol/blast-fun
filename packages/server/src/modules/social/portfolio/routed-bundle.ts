import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { INDEX_PAGES, type RoutedBundle, type RoutedHistory } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { createReadCache } from "../read-cache.ts";
import { indexedRange } from "./routed-index.ts";

type Range = NonNullable<Awaited<ReturnType<typeof indexedRange>>>;

// Only immutable ranges behind an exact archive cursor are reusable. Keep
// decoded receipts, never raw proofs. A lagging replica can catch up on retry.
export function bundleReader(database?: () => ReadableDatabase) {
  const ranges = createReadCache<Range>(15 * 60_000, 16);
  return async (head: RoutedHistory): Promise<RoutedBundle> => {
    const bundle: RoutedBundle = { head, indexed: [], before_ms: null };
    if (!database) return bundle;
    const seen = new Set(head.trades.map(t => t.digest));
    let page = head;
    let oldest = Date.parse(head.trades.at(-1)?.timestamp ?? "") || Infinity;
    let size = Buffer.byteLength(JSON.stringify(head));
    while (page.next && bundle.indexed.length < INDEX_PAGES) {
      const cursor = page.next;
      const upper = Number(cursor.split(".")[1]);
      if (cursor !== head.address + "." + upper || !(upper > 0 && upper <= page.through)) break;
      const range = await ranges.read(cursor, async () => {
        const result = await indexedRange(database, head.address, upper);
        if (!result) throw new Error("Missing wallet range");
        return result;
      }).catch(() => undefined);
      if (!range) break;
      const time = oldestReceipt(range.page, oldest, seen);
      if (time === null) break;
      oldest = time;
      size += Buffer.byteLength(JSON.stringify(range.page));
      if (size > 3_500_000) break;
      page = range.page;
      bundle.indexed.push(page);
      bundle.before_ms = boundaryTime(range.anchor, oldest, seen);
      if (range.atFloor) break;
    }
    return bundle;
  };
}

function boundaryTime(anchor: Range["anchor"], oldest: number, seen: Set<string>) {
  if (!anchor || seen.has(anchor.digest) || !(anchor.time > 0 && anchor.time <= oldest)) return null;
  return anchor.time;
}

function oldestReceipt(older: RoutedHistory, time: number, seen: Set<string>) {
  for (const trade of older.trades) {
    const timestamp = Date.parse(trade.timestamp);
    if (timestamp > time || seen.has(trade.digest)) return null;
    seen.add(trade.digest);
    time = timestamp;
  }
  return time;
}
