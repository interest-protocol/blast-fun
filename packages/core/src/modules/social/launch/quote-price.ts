import { exactDecimal } from "@blast/core/lib/exact-amount.ts";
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
  // The default amounts follow the live price, so the launch opens at the same market cap the
  // coin page then shows. A single trade must never lower the floor, so it keeps the median.
  return { rate: history.price_usd, floorRate: median.usd };
}
