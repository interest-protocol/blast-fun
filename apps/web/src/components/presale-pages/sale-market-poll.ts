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
