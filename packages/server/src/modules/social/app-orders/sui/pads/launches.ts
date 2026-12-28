import { LRUCache } from "lru-cache";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { PadReader } from "@blast/server/modules/social/pads/read.ts";

import { PAD_KINDS } from "./contracts.ts";

/** Most coins are on no other launchpad, and each price asks, so that answer is kept too. */
const ABSENT_MS = 30_000;

/** Finds the curve of a coin that another launchpad made. One that is found never changes. */
export function createPadLaunches(reader: Pick<PadReader, "coin">) {
  const known = new LRUCache<string, { launchId: string | null }>({ max: 5_000 });
  return async function launchOf(coinType: string): Promise<string | null> {
    const kept = known.get(coinType);
    if (kept) return kept.launchId;
    try {
      const coin = await reader.coin(coinType);
      const launchId = coin && PAD_KINDS.some(({ pad }) => pad === coin.pad) ? coin.launch_id : null;
      known.set(coinType, { launchId }, launchId === null ? { ttl: ABSENT_MS } : {});
      return launchId;
    } catch {
      // Without the indexer, coins in pools and on Blast's own launches still trade.
      observeMetric("social.app_order", { outcome: "pad_lookup_failed" });
      return null;
    }
  };
}
