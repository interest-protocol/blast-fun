import { quoteOf, raisedAmount, readsInCoin } from "@blast/core/web/format.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { n, tinySaleFunding, saleMoney, saleShort, type QuoteSource } from "@blast/core/modules/presale/presentation.ts";

/**
 * The raise chart of a launched coin: pure, so what the chart library is given is tested once. The x axis runs from the
 * sale's open to its end, the y axis from 0 to the larger of 112% of the target and 106% of what was raised (however
 * small: a test sale's 0.02 SUI fills the plot as $250K does). Heights are in the sale's own coin (R3-40): dollars for a
 * USDC sale, the quote atoms over the decimals for a SUI sale.
 */

/** A raise point as the read answers it: `[ms, usd, atoms]` (R3-40 added the atoms). */
export type RaiseSample = readonly [number, string, string?];

/** Use quote units when a USDC read rounds a positive amount to zero. Older points may carry only dollars. */
function quoteHeight(sale: QuoteSource, usd: string | null, atoms?: string): number {
  if (readsInCoin(quoteOf(sale))) return n(atoms) / 10 ** sale.quote_decimals;
  return usd !== null && n(usd) === 0 && atoms ? n(atoms) / 10 ** sale.quote_decimals : n(usd);
}

function pointValue(sale: QuoteSource, point: RaiseSample): number {
  return quoteHeight(sale, point[1], point[2]);
}

/** The raised total at `t` from the downsampled series (the last point at or before it), in the sale's unit (dollars without one). */
export function raisedAt(points: readonly RaiseSample[], t: number, sale?: QuoteSource): number {
  let value = 0;
  for (const point of points) {
    if (point[0] > t) break;
    value = sale ? pointValue(sale, point) : n(point[1]);
  }
  return value;
}

/** One point of the drawn line: a time and the total raised by then. */
type RaisePoint = Readonly<{ t: number; v: number }>;

export type RaiseGeometry = Readonly<{
  /** The x axis: the sale's open and its end. */
  t0: number;
  t1: number;
  /** The y axis tops out here. */
  maxV: number;
  target: number;
  total: number;
  /** From zero at the open, through every point, flat to the right edge at the total. */
  line: readonly RaisePoint[];
}>;

export function raiseGeometry(detail: SocialPresaleDetail): RaiseGeometry {
  const sale = detail.presale;
  const points = detail.raise.points;
  const quote: QuoteSource = { quote_symbol: sale.quote_symbol, quote_decimals: sale.quote_decimals };
  const target = quoteHeight(sale, sale.target_usd, sale.target_atoms);
  const t0 = sale.opened_ms ?? sale.start_ms;
  const t1 = sale.end_ms;
  const last = points.at(-1);
  const total = last ? pointValue(quote, last) : 0;
  return {
    t0,
    t1,
    // No floor but for a sale with neither a target nor a raise.
    maxV: Math.max(target * 1.12, total * 1.06) || 1,
    target,
    total,
    line: [{ t: t0, v: 0 }, ...points.map((point) => ({ t: point[0], v: pointValue(quote, point) })), { t: t1, v: total }],
  };
}

/**
 * The words the chart prints, in the sale's own coin (R3-40, the gate's `qm`
 * and `qs`): its accessible name, `Total raised over time: 99,970 SUI of
 * 100,000 SUI`, and the target line's label, `Target 100K SUI`.
 */
export function raiseLabels(detail: SocialPresaleDetail): Readonly<{ label: string; target: string }> {
  const sale = detail.presale;
  const final = detail.raise.points.at(-1);
  // A series with no point yet is a raise of nothing.
  const last = final ? { usd: final[1], atoms: final[2] ?? null } : { usd: "0", atoms: "0" };
  const tiny = tinySaleFunding(sale, last);
  const raised = raisedAmount(quoteOf(sale), last, { usd: sale.target_usd, atoms: sale.target_atoms });
  return {
    label: `Total raised over time: ${tiny?.raised ?? saleMoney(sale, raised.usd, raised.atoms)} of ${tiny?.target ?? saleMoney(sale, sale.target_usd, sale.target_atoms)}`,
    target: `Target ${tiny?.target ?? saleShort(sale, sale.target_usd, sale.target_atoms)}`,
  };
}
