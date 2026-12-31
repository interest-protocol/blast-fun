import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { poolPrices } from "#web/components/charts/candle-data.ts";
import type { ChartPriceRead, KnownChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";

/**
 * The price on screen, which every move beside it is measured at: the pool's last close and the rate the page writes it at,
 * both also while they wait for proof. `usd` is null without a rate: the page shows the close in the quote coin then.
 */
export type ShownPrice = Readonly<{ usd: string | null; rate: string | null; close: KnownChartPrice; asOfMs: number }>;

/** Null while no price is on screen: none is read yet, or the dollar view still waits for its first rate. In the quote coin the price is there before that rate. */
export function shownPrice(units: Readonly<{ memeDecimals: number; quoteDecimals: number }> | null, currency: Pick<CoinPriceCurrency, "rate"> & Partial<Pick<CoinPriceCurrency, "pending">> | null | undefined, read: ChartPriceRead | null): ShownPrice | null {
  const rate = currency?.rate ?? null;
  const asOfMs = read?.provenance.timestampMs;
  if (!units || read?.price == null || asOfMs == null || currency?.pending) return null;
  const prices = poolPrices(units.memeDecimals, units.quoteDecimals, rate);
  return { usd: prices.usd ? prices.price(read.price) : null, rate, close: read, asOfMs };
}

/**
 * Whether the price on screen belongs to a period that began at `fromMs`: a later opening price measures none from before it.
 * A confirmed price is the price now, however long ago its last trade was. One that waits for proof is of its own time.
 */
export const inPeriod = (shown: ShownPrice | null, fromMs: number): boolean => !shown?.close.behindFence || shown.asOfMs >= fromMs;

/** Ours: a move this small either way, in basis points, is written as none (0.00%). */
const NO_MOVE_BPS = 2;

/**
 * A server's own move (`bps`) at a price `times` the one it was measured at. The move says where its period opened only to
 * within its rounding, either to the nearest basis point or toward zero. Null where that leaves open whether the price went
 * up or down, or without `times`.
 */
export function carriedMove(bps: number | null, times: number | null): number | null {
  if (bps === null || times === null || !(times > 0 && Number.isFinite(times))) return null;
  const at = (move: number) => (10_000 + move) * times - 10_000;
  const [under, over] = bps === 0 ? [1, 1] : bps > 0 ? [0.5, 1] : [1, 0.5];
  const least = at(bps - under);
  const most = at(bps + over);
  if (least < 0 && most > 0) return Math.max(-least, most) <= NO_MOVE_BPS ? 0 : null;
  return Math.round(at(bps)) || 0;
}

/** The same for a read's own move, measured at its price of `usd`. It stands as it is while no price is on screen. */
export function moveAt(shown: ShownPrice | null, bps: number | null, usd: string | null): number | null {
  if (!shown) return bps;
  return carriedMove(bps, shown.usd === null || usd === null ? null : Number(shown.usd) / Number(usd));
}
