import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import type { TraderFlow, TraderGroup } from "@blast/core/modules/social/contracts/smart-money.ts";
import { scaledLevel, type LevelMarket, type TradeLevel } from "../../charts/kline/trade-levels.ts";

export type TraderMarket = LevelMarket & Readonly<{
  quoteType?: string | null;
  curve?: boolean;
  venue?: string | null;
}>;

/** Filter venues and quote before adding raw atoms. Losing exits by a qualifying wallet count too. */
export function traderLevels(cohort: TraderGroup, group: NonNullable<TradeLevel["group"]>, market: TraderMarket, showMarks: boolean) {
  const quote = market.quoteType && quotePriceType(market.quoteType);
  function visible(row: TraderFlow) {
    return quote && (row.venue === market.venue || (market.curve && row.venue === "blast_curve")) &&
      quotePriceType(row.quote) === quote && /^[1-9]\d*$/.test(row.quoteAmount) && /^[1-9]\d*$/.test(row.amount);
  }
  const totals = cohort.totals.filter(visible);
  const recent = showMarks ? cohort.recent.filter(visible) : [];
  return (["buy", "sell"] as const).flatMap(side => {
    const rows = totals.filter(row => row.side === side);
    const count = rows.reduce((n, r) => n + r.fills, 0);
    const paid = rows.reduce((n, r) => n + BigInt(r.quoteAmount), 0n);
    const tokens = rows.reduce((n, r) => n + BigInt(r.amount), 0n);
    const [level] = scaledLevel(side, count, paid, tokens, market);
    if (!level) return [];
    const marks = recent.filter(row => row.side === side).flatMap(row => {
      const [point] = scaledLevel(side, 1, BigInt(row.quoteAmount), BigInt(row.amount), market);
      return point ? [{ timestampMs: row.timestampMs, value: point.value, quote: BigInt(row.quoteAmount), meme: BigInt(row.amount) }] : [];
    });
    return [{ ...level, group, marks }];
  });
}
