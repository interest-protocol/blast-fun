import { createSemaphore, type Semaphore } from "@blast/server/lib/concurrency.ts";
import type { MarketUpstream } from "./routes.ts";

/** How long a reader waits for a place: a ranking that isn't slow is done by then. */
const WAIT_MS = 500;
/** How long a coin's rankings rest after one failed. blast-infra may still work on it when this server has stopped waiting. */
export const RANKING_REST_MS = 3_000;

const LISTS = /^\/v1\/pads\/coins\/([^/]+)\/(trades|holders|traders)$/;

/** The coin of a read that goes through all of its wallets or trades, or null for one that doesn't. */
function rankedCoin(url: URL): string | null {
  const [, coin, list] = LISTS.exec(url.pathname) ?? [];
  if (!coin) return null;
  const asked = [...url.searchParams.keys()].filter((name) => name !== "limit" && name !== "before" && name !== "pad");
  return list === "traders" || (asked.length > 0 && !asked.includes("trader")) ? coin : null;
}

const busy = () => Response.json({ error: { code: "not_ready", message: "This list is busy. Try again shortly." } }, { status: 503 });

export type RankingSlots = Readonly<{ slots: Semaphore; rests: Map<string, number> }>;
export const rankingSlots = (limit: number): RankingSlots => ({ slots: createSemaphore(limit), rests: new Map() });

/**
 * At most `slots` rankings of coins at once from this process, so that they never take the places of its other reads, and
 * none of a coin whose last one just failed. blast-infra has a limit of its own for all servers together (`READER_PAD_LISTS`).
 * The public lists are shared before they come here (`public-cache.ts`).
 */
export function boundedRankings(fetch: MarketUpstream["fetch"], { slots, rests }: RankingSlots, now = Date.now): MarketUpstream["fetch"] {
  return async (input, init) => {
    const coin = rankedCoin(new URL(input instanceof Request ? input.url : String(input)));
    if (coin === null) return fetch(input, init);
    for (const [rested, until] of rests) if (until <= now()) rests.delete(rested);
    if (rests.has(coin)) return busy();
    let release;
    try {
      release = await slots.acquire(WAIT_MS);
    } catch {
      return busy();
    }
    let failed = true;
    try {
      const response = await fetch(input, init);
      failed = response.status >= 500;
      return response;
    } finally {
      release();
      if (failed) rests.set(coin, now() + RANKING_REST_MS);
    }
  };
}
