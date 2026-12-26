import { pollInterval } from "#web/lib/query/polling.ts";

/**
 * The market reads' timer: every 15 s, or every 60 s while the tab's stream is live (the live
 * screen). The stream sends the coin's stats whenever a trade, balance or lifecycle change moves
 * them, so a quiet coin's last read stays current; the slow read keeps the day's move, liquidity
 * and top holders from going stale. A failed read retries at the 15 s pace.
 */
export function marketPoll(listening: boolean) {
  return (query: Parameters<typeof pollInterval>[1] & Readonly<{ state: Readonly<{ status: string }> }>) => pollInterval(listening && query.state.status !== "error" ? 60_000 : 15_000, query);
}

/**
 * The move chips' timer: every 2 minutes, stream or no stream.
 *
 * The chips show 5m, 1h and 4h. The fastest of those moves over five minutes, so re-reading it
 * every 15 seconds buys a figure nobody can see change and costs four requests a minute per tab --
 * at 10,000 tabs, the difference between about 667 origin requests a second and about 83. The
 * stream does not answer these windows (it carries 1m, 5m, 1h, 6h and 24h, and the site compares
 * coins on the read's set), so this read is the only source and its pace is the whole cost.
 *
 * A failed read still retries at the shared fast pace: an outage is the one time a stale chip is
 * worth a request. `pollInterval` is what rests the timer while the tab is hidden.
 */
export function moveChipPoll() {
  return (query: Parameters<typeof pollInterval>[1] & Readonly<{ state: Readonly<{ status: string }> }>) =>
    pollInterval(query.state.status === "error" ? 15_000 : 120_000, query);
}

type CoinsAnswer = Readonly<{ coins: readonly Readonly<{ trader_stats?: unknown }>[] }>;
type CoinsQuery = Parameters<typeof pollInterval>[1] & Readonly<{ state: Readonly<{ status: string; data?: CoinsAnswer }> }>;

/** How long after a page opens a coin read without trader stats is asked again at the fast pace. */
export const STATS_RETRY_MS = 60_000;

/**
 * Whether a coin read came without its trader stats and is still worth asking again. A read that
 * missed the server's holder-health budget carries no Top 10 or Dev, and the Checks card shows no
 * level but High until they land. Re-reads run for the page's first minute only, timed from when
 * the page opened (`openedAt`), not from the shared cache entry, so a page reopened later gets its
 * own minute; after it the card stands on the checks it has.
 */
export function statsRetrying(data: CoinsAnswer | undefined, answeredAt: number, openedAt: number): boolean {
  // Every coin, not only `tradable` ones: that flag marks a graduated pool coin, and a bonding coin
  // (the usual case) is not one. A row that never carries stats costs at most the minute's re-reads.
  return data?.coins.some((coin) => coin.trader_stats === undefined) === true && answeredAt - openedAt < STATS_RETRY_MS;
}

/** When the read last answered, a failure included: an outage past the first minute ends the wait too. */
export function answeredAt(state: Readonly<{ dataUpdatedAt: number; errorUpdatedAt: number }>): number {
  return Math.max(state.dataUpdatedAt, state.errorUpdatedAt);
}

/**
 * The pace of those re-reads. The server keeps a holder read that finished late, but a public answer is shared for 10 s
 * and served once more while it is renewed: at 6 s the renewed one is here after about 18 s, at 15 s it took 30 s.
 */
const STATS_POLL_MS = 6_000;

/** `marketPoll`, at `STATS_POLL_MS` while the read lacks trader stats (`statsRetrying`): about ten reads in an open tab, most of them cache hits. */
export function traderStatsPoll(listening: boolean, openedAt: number) {
  const poll = marketPoll(listening);
  return (query: CoinsQuery) => statsRetrying(query.state.data, answeredAt(query.state), openedAt) ? pollInterval(STATS_POLL_MS, query) : poll(query);
}
