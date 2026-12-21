import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { SOCIAL_HOME_ACTIVITY_STREAM_PATH } from "@blast/core/modules/social/contracts/home.ts";
import { homeActivityStreamReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import { isTestQuoteType } from "#web/lib/test-launches.ts";
import { homeTickerCoin } from "./ticker-coin.ts";
import type { HomeTickerTrade } from "./use-home-board.ts";

export const RECENT_BUYS_PATH = SOCIAL_HOME_ACTIVITY_STREAM_PATH + "?recent=buys";
const snapshot = homeActivityStreamReadSchema.pick({ clock_ms: true, events: true });
export const BUY_SNAPSHOT_MS = 30_000;
export type RecentBuy = HomeTickerTrade & { readonly callsign?: string; readonly nameUntil?: number };
export type RecentBuysPage = Readonly<{ clock_ms: number; buys: readonly RecentBuy[] }>;

/** The server and browser cache the same small, public projection. Never replay a snapshot as a live alert. */
export function readRecentBuys(value: unknown): RecentBuysPage {
  const { events, clock_ms } = snapshot.parse(value);
  const buys: RecentBuy[] = [];
  for (const event of events) {
    const { coin, quote, actor } = event;
    if (event.kind !== "trade_buy" || !homeTickerCoin(coin.coin_type) || !quote || isTestQuoteType(quote.quote_type)) continue;
    if (!quote.quote_symbol || quote.quote_decimals === null) continue;
    const amount = Number(quote.atoms) / 10 ** quote.quote_decimals;
    if (!(amount > 0) || !Number.isFinite(amount)) continue;
    buys.push({
      id: event.activity_id, position: event.activity_id, side: "buy", atMs: event.occurred_at_ms,
      coin: { ...coin, launch_id: null }, amount, pay: quote.quote_symbol, big: false, expiresAt: 0,
      actor: actor.type === "address" ? actor.address : null,
      ...(actor.type === "account" && { callsign: actor.callsign, nameUntil: clock_ms + BUY_SNAPSHOT_MS }),
    });
  }
  return { clock_ms, buys };
}

/** A snapshot can arrive after a live fill. Match its indexed position, including a corrected live ID. */
export function latestBuys(live: readonly HomeTickerTrade[], saved: readonly RecentBuy[], own: ReadonlySet<string>, callsign?: string | null) {
  const buys = new Map<string, RecentBuy>();
  const candidates: readonly RecentBuy[] = [...saved, ...live];
  for (const row of candidates) {
    if (row.side !== "buy") continue;
    const key = row.coin.coin_type + ":" + (row.position ?? row.id);
    const previous = buys.get(key);
    const actor = row.actor ?? previous?.actor;
    buys.set(key, previous ? { ...previous, ...row, actor: actor ?? null } : row);
  }
  return Array.from(buys.values())
    .filter(row => !(row.actor && own.has(row.actor)) && !(row.callsign && row.callsign === callsign))
    .sort((a, b) => b.atMs - a.atMs ||
      compareEventCursors(b.position ?? b.id, a.position ?? a.id)).slice(0, 10);
}


/** Home's 30 s clock drops a snapshot name within the 60 s naming lifetime, even if a refresh fails. */
export function snapshotBuyer(row: RecentBuy, nowMs: number) {
  return row.nameUntil && nowMs < row.nameUntil ? row.callsign : undefined;
}
