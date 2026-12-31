import type { PriceAlert } from "@blast/core/web/contracts/price-alerts.ts";

import { browserLists } from "#web/lib/browser-storage.ts";
import { crossingKey } from "./price-alert-model.ts";

const TOLD = "blast:price-alerts:told";
/** Crossings remembered. The server forgets one it was told of after a while, too. */
const KEPT = 200;
const lists = browserLists((kept): kept is string => typeof kept === "string");

/**
 * Takes the crossings that no tab of this browser has said yet, for this one to say: two tabs that hear of one at once
 * never both do. Null, and nothing taken, where this one can't say them any more once its turn comes.
 */
export async function takeCrossings(fresh: readonly PriceAlert[], still: () => boolean): Promise<PriceAlert[] | null> {
  const take = () => {
    if (!still()) return null;
    const told = lists.read(TOLD), known = new Set(told);
    const mine = fresh.filter((alert) => !known.has(crossingKey(alert)));
    if (mine.length) lists.write(TOLD, [...told, ...mine.map(crossingKey)].slice(-KEPT));
    return mine;
  };
  return navigator.locks ? navigator.locks.request(TOLD, take) : take();
}
