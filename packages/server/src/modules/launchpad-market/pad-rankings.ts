import { createSemaphore, type Semaphore } from "@blast/server/lib/concurrency.ts";
import type { MarketUpstream } from "./routes.ts";

/** How long a reader waits for a place: a ranking that isn't slow is done by then. */
const WAIT_MS = 500;
/** How long a coin's rankings rest after one failed, unless the answer names a longer time. blast-infra may still work on it when this server has stopped waiting. */
export const RANKING_REST_MS = 3_000;
const REST_MOST_MS = 30_000;
/** The most trades of some wallets that blast-infra looks at beside its other reads (`LOOKED_AT` there). */
const LOOKED_AT = 25_000;

const LISTS = /^\/v1\/pads\/(?:coins\/([^/]+)\/)?(trades|holders|traders)$/;
type Asked = Readonly<Record<string, unknown>>;

/**
 * Whether a list goes through all of its coin's wallets or trades: what blast-infra itself counts as one (`src/read/committed/pad_wallets.rs`).
 * Places, times and wallets of trades come from an index there, so a list by those alone looks at no more than its page.
 */
const WHOLE: Readonly<Record<string, (asked: Asked, wallets: number | null) => boolean>> = {
  trades: (asked, wallets) => asked.min_usd !== undefined || asked.label !== undefined
    || (asked.side !== undefined && asked.trader === undefined && wallets === null)
    || (wallets ?? 1) * Number(asked.limit ?? 25) > LOOKED_AT,
  holders(asked, wallets) {
    if (asked.trend !== undefined) return true;
    if (wallets !== null) return false;
    const { sort = "balance", order = "desc", offset = 0 } = asked;
    return (sort !== "balance" && sort !== "value") || order !== "desc" || asked.pnl !== undefined || asked.label !== undefined || Number(offset) > 1_000;
  },
  traders: () => true,
};

/** The coin of a read that goes through all of it, or null for one that doesn't. The lists for some wallets alone are `POST`s: their body says what another's query does. */
function rankedCoin(url: URL, body: unknown): string | null {
  const [, path, list] = LISTS.exec(url.pathname) ?? [];
  if (!list) return null;
  const asked: Asked = typeof body === "string" ? (JSON.parse(body) as Asked) : Object.fromEntries(url.searchParams);
  // Trades in several coins come from an index of each wallet's own. blast-infra bounds them itself, and they would have no one coin to rest.
  const [named, ...others] = Array.isArray(asked.launch_ids) ? (asked.launch_ids as string[]) : [];
  const coin = path ?? named;
  if (!coin || others.length > 0) return null;
  return WHOLE[list]!(asked, Array.isArray(asked.wallets) ? asked.wallets.length : null) ? coin : null;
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
    const coin = rankedCoin(new URL(input instanceof Request ? input.url : String(input)), init?.body);
    if (coin === null) return fetch(input, init);
    for (const [rested, until] of rests) if (until <= now()) rests.delete(rested);
    const resting = () => (rests.get(coin) ?? 0) > now();
    if (resting()) return busy();
    let release;
    try {
      release = await slots.acquire(WAIT_MS);
    } catch {
      return busy();
    }
    // The one before it in the queue may have failed meanwhile.
    if (resting()) return (release(), busy());
    let rest = RANKING_REST_MS;
    try {
      const response = await fetch(input, init);
      const asked = Number(response.headers.get("retry-after") ?? 0) * 1_000;
      rest = response.status >= 500 || response.status === 429 ? Math.min(Math.max(rest, asked || 0), REST_MOST_MS) : 0;
      return response;
    } finally {
      if (rest > 0) rests.set(coin, now() + rest);
      release();
    }
  };
}
