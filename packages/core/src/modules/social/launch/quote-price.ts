import { compareExact, exactDecimal, multiplyExact } from "@blast/core/lib/exact-amount.ts";
import { CREATE_QUOTE_TYPE, CREATE_USDSUI_QUOTE_TYPE, quotePriceType } from "../contracts/create.ts";
import { PRICE_WINDOW_MS, type SocialPriceHistory } from "../contracts/prices.ts";
import { CATALOG_QUOTE_COINS } from "../portfolio/core-coins.ts";
import { priceMedian, type MedianPoint } from "../prices/median.ts";

export function launchPriceSource(quoteType: string) {
  const type = quotePriceType(quoteType);
  if (type === CREATE_QUOTE_TYPE || type === CREATE_USDSUI_QUOTE_TYPE) return "par";
  return CATALOG_QUOTE_COINS.some(coin => coin.coinType === type) ? "pool" : "pyth";
}

const THREE_DAYS = 3 * PRICE_WINDOW_MS["24h"];
const HOUR = PRICE_WINDOW_MS["1h"];
const DAY_HOURS = PRICE_WINDOW_MS["24h"] / HOUR;
const DISCOUNTS = [5, 15, 30, 40] as const;
export type LaunchDiscount = 0 | typeof DISCOUNTS[number];

/**
 * Sample the price standing at each hour, including both ends of the 72h window.
 * That gives 49 overlapping 24h returns. Choose the smallest discount that
 * would have kept at least 90% of them within the USD target, capped at 40%.
 * Compare by multiplication so even tiny quote prices stay exact.
 */
function poolDiscount(points: readonly MedianPoint[], start: number) {
  let index = 0;
  const hourly = Array.from({ length: THREE_DAYS / HOUR + 1 }, (_, hour) => {
    const at = start + hour * HOUR;
    while (index + 1 < points.length && points[index + 1]![0] <= at) index++;
    return exactDecimal(points[index]![1])!;
  });
  const ends = hourly.slice(DAY_HOURS);
  for (const discount of DISCOUNTS) {
    const retained = { n: BigInt(100 - discount), scale: 2 };
    const covered = ends.filter((end, i) => compareExact(multiplyExact(end, retained), hourly[i]!) <= 0);
    if (covered.length * 10 >= ends.length * 9) return discount;
  }
  return 40;
}

/**
 * The unthinned 7d read gives hourly pool marks in USD, ending at the chain clock.
 * Clip the price already standing at the cutoff to exactly 72 hours ago.
 * Reject missing history instead of stretching a partial series across three days.
 */
export function poolLaunchPrices(history: SocialPriceHistory) {
  const end = history.from_ms + PRICE_WINDOW_MS["7d"];
  const start = end - THREE_DAYS;
  const spot = exactDecimal(history.price_usd);
  if (!spot?.n || history.tier !== "1h" || history.points.at(-1)?.[0] !== end) return null;
  const points: MedianPoint[] = [];
  // Allow for hourly marks near either edge of a bucket. Longer gaps lack a reliable price.
  for (const [at, usd] of history.points) {
    if (at < start - 2 * HOUR) continue;
    if (!exactDecimal(usd)?.n) return null;
    if (at <= start) {
      points[0] = [start, usd];
      continue;
    }
    const last = points.at(-1);
    if (!last || at - last[0] > 2 * HOUR || at < last[0]) return null;
    if (last[0] === at) points.pop();
    points.push([at, usd]);
  }
  const median = priceMedian(points, THREE_DAYS);
  if (!median) return null;
  // A higher divisor suggests fewer coins. A dip can't inflate the target and a
  // spike can ease the suggestion, but a single trade must never lower the floor.
  const rate = compareExact(spot, exactDecimal(median.usd)!) > 0 ? history.price_usd : median.usd;
  return { rate, floorRate: median.usd, discountPct: poolDiscount(points, start) };
}
