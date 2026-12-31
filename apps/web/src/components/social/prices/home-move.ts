import { HOME_WINDOW_MS, type HomeCoin } from "@blast/core/web/contracts/home.ts";

import { marketValuesAt, marketValuesCheckpoint, valuesPageCheckpoint } from "#web/components/social/coin-home/market-refresh.ts";
import { movePeriod, shortPeriod } from "#web/lib/home-window.ts";
import { periodMove, type PeriodMove } from "./day-move.ts";
import { dayOpenServes } from "./day-open.ts";
import { inPeriod, type ShownPrice } from "./shown-price.ts";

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

/** When the coin's prices began, as far as the page (`launchedMs`) and Home say: its launch, or the first price of a coin with less than a day of them. */
export const coinBegan = (home: HomeRead | null, launchedMs?: number | null): number | null =>
  Math.max(launchedMs ?? 0, home?.coin.launched_ms ?? 0, home?.coin.change_24h_from_ms ?? 0) || null;

/** Home's own hour of the coin at the price on screen. Not counted where Home was not asked for hours. */
export function homeHour(home: HomeRead | null, shown: ShownPrice | null, now: number | null, forMs?: number): PeriodMove | undefined {
  if (!home || home.asOf === undefined || !(home.coin.live_inputs ?? home.coin.mobile_market)) return undefined;
  const { coin, asOf, checkpoint: answer, priceCheckpoint: price } = home;
  return periodMove({ fromMs: asOf - HOME_WINDOW_MS["1h"], open: coin.live_inputs?.open_1h_usd ?? null, bps: coin.mobile_market?.change_1h_bps ?? null, usd: coin.price_usd,
    answer, price, serves: homeServes(home, now, forMs), beganMs: coinBegan(home) }, shown);
}

/**
 * Home's 24h move at the price on screen (`periodMove`). Home's opening price is good for a minute and read once a minute, so
 * it serves a little longer, up to `forMs` (`dayOpenServes`), and for a coin with less than a day of prices only until its
 * first day is over. `bps` is undefined where Home's answer does not serve that price, and null where it says no move.
 * `period` is what the move covers, "24h" or less, and `day` the same move among the page's others (`leadingMove`), for a full
 * day only.
 */
export function homeDay(home: HomeRead, shown: ShownPrice | null, now: number | null, forMs?: number): Readonly<{ bps: number | null | undefined; period: string; day?: PeriodMove | undefined }> {
  const { coin, asOf, checkpoint: answer, priceCheckpoint: price } = home;
  const dayMs = HOME_WINDOW_MS["24h"];
  const from = coin.change_24h_from_ms;
  const fromMs = from ?? (asOf ?? 0) - dayMs;
  const reads = homeServes(home, now, forMs);
  const serves = (priceAsOf?: number) => reads(priceAsOf) && (priceAsOf ?? 0) < (from ?? Infinity) + dayMs;
  const day = periodMove({ fromMs, open: coin.live_inputs?.open_24h_usd ?? null, bps: coin.change_24h_bps, usd: coin.price_usd, answer, price, serves, beganMs: coinBegan(home) }, shown);
  const period = shortPeriod(asOf !== undefined ? movePeriod(coin, "24h", asOf) : undefined);
  const counts = serves(shown?.asOfMs) && inPeriod(shown, fromMs);
  return { bps: counts ? day?.bps ?? null : undefined, period, day: period === "24h" ? day : undefined };
}
