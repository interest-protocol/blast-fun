import { HOME_WINDOW_MS, type HomeCoin } from "@blast/core/web/contracts/home.ts";

import { homeAnswer, homeOpenings, openingReadAt, type HomeOpening, type HomeOpenings } from "#web/components/social/coin-home/market-refresh.ts";
import { movePeriod, shortPeriod } from "#web/lib/home-window.ts";
import { periodMove, type Opening, type PeriodMove } from "./day-move.ts";
import { dayOpenServes } from "./day-open.ts";
import { inPeriod, type ShownPrice } from "./shown-price.ts";

/** Home's row of one coin and the newest opening price it has sent for each period, with when that was so on this device's clock (`readAt`). `answer`: Home's newest answer. */
export type HomeRead = Readonly<{ coin: HomeCoin; openings: HomeOpenings; readAt: Readonly<Record<keyof HomeOpenings, number>>; answer: ReturnType<typeof homeAnswer> }>;

/** What Home's `page`, answered at `answeredAt`, says of `coin`. */
export function homeRead(page: unknown, coin: HomeCoin | null, answeredAt: number): HomeRead | null {
  if (!page || !coin) return null;
  const openings = homeOpenings(page, coin);
  const readAt = (period: keyof HomeOpenings) => openingReadAt(page, coin, openings[period], answeredAt);
  return { coin, openings, readAt: { "1h": readAt("1h"), "24h": readAt("24h") }, answer: homeAnswer(page, coin) };
}

/** When the coin's prices began, as far as the page (`launchedMs`) and Home say: its launch, or the first price of a coin with less than a day of them. */
export const coinBegan = (home: HomeRead | null, launchedMs?: number | null): number | null =>
  Math.max(launchedMs ?? 0, home?.coin.launched_ms ?? 0, home?.openings["24h"].fromMs ?? 0) || null;

/** One of Home's opening prices, as the page's others are (`periodMove`). It serves for this page and for a price of `priceAsOf` by its own time (`dayOpenServes`). */
function homeOpening(home: HomeRead, period: keyof HomeOpenings, now: number | null, forMs?: number): Opening {
  const { open, bps, usd, fromMs, untilMs, asOfMs, checkpoint }: HomeOpening = home.openings[period];
  const { answer: { checkpoint: latest, asOfMs: latestMs }, readAt } = home;
  return {
    open, bps, usd, fromMs: fromMs ?? (asOfMs ?? 0) - HOME_WINDOW_MS[period], answer: checkpoint, beganMs: coinBegan(home),
    serves: (priceAsOf) => dayOpenServes({ until: untilMs, priceAsOf, readAt: readAt[period], now, forMs }),
    latest: latestMs === undefined ? undefined : { answer: latest, fromMs: latestMs - HOME_WINDOW_MS[period] },
  };
}

/** Home's own hour of the coin at the price on screen. Not counted where Home was not asked for hours. */
export function homeHour(home: HomeRead | null, shown: ShownPrice | null, now: number | null, forMs?: number): PeriodMove | undefined {
  if (!home || home.openings["1h"].asOfMs == null || !(home.coin.live_inputs ?? home.coin.mobile_market)) return undefined;
  return periodMove(homeOpening(home, "1h", now, forMs), shown);
}

/**
 * Home's 24h move at the price on screen (`periodMove`). Home's opening price is good for a minute and read once a minute, so
 * it serves a little longer, up to `forMs` (`dayOpenServes`), and for a coin with less than a day of prices only until its
 * first day is over. `bps` is undefined where Home's answer does not serve that price, and null where it says no move.
 * `period` is what the move covers, "24h" or less. `move` is the same among the page's others (`leadingMove`), and `day` too, for
 * a full day only.
 */
export function homeDay(home: HomeRead, shown: ShownPrice | null, now: number | null, forMs?: number): Readonly<{ bps: number | null | undefined; period: string; move?: PeriodMove | undefined; day?: PeriodMove | undefined }> {
  const { fromMs: from, asOfMs } = home.openings["24h"];
  const reads = homeOpening(home, "24h", now, forMs);
  const serves = (priceAsOf?: number) => reads.serves(priceAsOf) && (priceAsOf ?? 0) < (from ?? Infinity) + HOME_WINDOW_MS["24h"];
  const move = periodMove({ ...reads, serves }, shown);
  const period = shortPeriod(asOfMs == null ? undefined : movePeriod({ launched_ms: home.coin.launched_ms, change_24h_from_ms: from }, "24h", asOfMs));
  const counts = serves(shown?.asOfMs) && inPeriod(shown, reads.fromMs);
  return { bps: counts ? move?.bps ?? null : undefined, period, move, day: period === "24h" ? move : undefined };
}
