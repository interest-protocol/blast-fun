import { HOME_COINS_MAX_IDS, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import { discoverRows } from "./app-home-following.ts";

/** New pool registrations can be available by exact lookup before the discovery catalog ships.
 * Keep those requests single-key. Batch every other saved key within the public read's bound. */
export function savedCoinBatches(ids: ReadonlySet<string>): string[][] {
  const batches: string[][] = [];
  let page: string[] = [];
  for (const id of ids) {
    const pool = id.includes("::") && indexedPoolCoin(id);
    if (pool && "trackingStartedAtMs" in pool) {
      batches.push([id]);
      continue;
    }
    if (page.length === HOME_COINS_MAX_IDS) page = [];
    if (!page.length) batches.push(page);
    page.push(id);
  }
  return batches.map(batch => batch.toSorted());
}

/** Market answers are public. Only the current viewer's saved keys choose private membership.
 * Keep the presale id across listing and the launch's coin type across graduation. */
export function savedCoinRows(ids: ReadonlySet<string>, coins: readonly HomeCoin[]) {
  const found = new Map(coins.map(coin => [homeCoinKey(coin), coin]));
  return discoverRows([...ids].flatMap(id => {
    const row = found.get(id);
    return row ? [row] : [];
  }));
}
