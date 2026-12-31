import { HOME_WINDOW_MS, type HomeCoin } from "@blast/core/web/contracts/home.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";

import { marketValuesAt, marketValuesCheckpoint, valuesPageCheckpoint } from "#web/components/social/coin-home/market-refresh.ts";
import { movePeriod, shortPeriod } from "#web/lib/home-window.ts";
import { hourMove, measuredAt, type PeriodMove } from "./day-move.ts";
import { dayOpenServes } from "./day-open.ts";
import { inPeriod, moveAt, type ShownPrice } from "./shown-price.ts";

/** Home's values of one coin, and when they were so: on Home's clock (`asOf`), on this device's (`readAt`), and the checkpoints of their page and of the price in them, which can be read after that page. */
export type HomeRead = Readonly<{ coin: HomeCoin; asOf: number | undefined; readAt: number; checkpoint: number; priceCheckpoint: number }>;

/** What Home's `page`, answered at `answeredAt`, says of `coin`. */
export function homeRead(page: Readonly<{ as_of: Readonly<{ timestamp_ms?: number | null }> }> | undefined, coin: HomeCoin | null, answeredAt: number): HomeRead | null {
  if (!page || !coin) return null;
  const checkpoint = valuesPageCheckpoint(page, coin) ?? -1;
  return { coin, asOf: page.as_of.timestamp_ms ?? undefined, readAt: marketValuesAt(page, coin, answeredAt), checkpoint, priceCheckpoint: marketValuesCheckpoint(page, coin) ?? checkpoint };
}

/** Whether that answer still measures a move for this page, and for a price of `priceAsOf` (`dayOpenServes`). */
function homeServes({ coin, readAt }: HomeRead, now: number | null, forMs?: number) {
  const until = coin.live_inputs?.open_24h_until_ms ?? coin.live_inputs?.baselines_until_ms ?? Infinity;
  return (priceAsOf?: number) => dayOpenServes({ until, priceAsOf, readAt, now, forMs });
}

/** Home's own hour of the coin at the price on screen. */
export function homeHour(home: HomeRead | null, shown: ShownPrice | null, now: number | null, forMs?: number): PeriodMove | undefined {
  if (!home || home.asOf === undefined) return undefined;
  const { coin, asOf, checkpoint: answer, priceCheckpoint: price } = home;
  return hourMove({ fromMs: asOf - HOME_WINDOW_MS["1h"], answer, price, bps: coin.mobile_market?.change_1h_bps ?? null, usd: coin.price_usd, open: coin.live_inputs?.open_1h_usd ?? null, serves: homeServes(home, now, forMs) }, shown);
}

/**
 * The move from the exact price Home's day opened at to the one on screen, in dollars (`usd`). Null without such an opening
 * price: Home's own move is taken to the price on screen then. Undefined for a price from before the day, one the day no
 * longer serves (`dayOpenServes`), or one from after a young coin's first day.
 */
function changeSinceDayOpen(coin: HomeCoin, shown: ShownPrice, usd: string, readTo: number, serves: (priceAsOf: number) => boolean): number | null | undefined {
  const dayMs = HOME_WINDOW_MS["24h"];
  const open = coin.live_inputs?.open_24h_usd;
  if (!inPeriod(shown, coin.change_24h_from_ms ?? readTo - dayMs)) return undefined;
  if (open == null || coin.change_24h_bps === null) return null;
  const asOf = shown.asOfMs;
  return serves(asOf) && asOf < (coin.change_24h_from_ms ?? asOf) + dayMs ? changeBps(usd, open) : undefined;
}

/** Undefined where Home's answer is too old, or the price on screen is not of its day. */
function dayAt({ coin, asOf }: HomeRead, shown: ShownPrice | null, serves: (priceAsOf?: number) => boolean): number | null | undefined {
  if (!serves()) return undefined;
  const measured = asOf !== undefined && shown?.usd != null ? changeSinceDayOpen(coin, shown, shown.usd, asOf, serves) : null;
  return measured === null ? moveAt(shown, coin.change_24h_bps, coin.price_usd) : measured;
}

/**
 * Home's 24h move at the price on screen, from its exact opening price where it can be (`changeSinceDayOpen`), else its own
 * move taken to that price (`moveAt`). Home's opening price is good for a minute and read once a minute, so it serves a
 * little longer, up to `forMs` (`dayOpenServes`). `bps` is undefined where Home's answer does not serve that price, and null
 * where it says no move. `period` is what the move covers, "24h" or less, and `day` the same move among the page's others
 * (`leadingMove`), for a full day only.
 */
export function homeDay(home: HomeRead, shown: ShownPrice | null, now: number | null, forMs?: number): Readonly<{ bps: number | null | undefined; period: string; day?: PeriodMove }> {
  const { coin, asOf, checkpoint: answer, priceCheckpoint } = home;
  const bps = dayAt(home, shown, homeServes(home, now, forMs));
  const period = shortPeriod(asOf !== undefined ? movePeriod(coin, "24h", asOf) : undefined);
  const opened = coin.change_24h_bps !== null || coin.live_inputs?.open_24h_usd != null;
  return { bps, period, day: opened && period === "24h" ? { bps: bps ?? null, answer, price: measuredAt(shown, priceCheckpoint) } : undefined };
}
