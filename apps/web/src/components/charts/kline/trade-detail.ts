import { createContext } from "react";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compactFigure, numberDecimal, readableUsd } from "#web/lib/market-format.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { clearsMinimum, hiddenKey, type MinTradeSize } from "./marker-filter.ts";
import type { TradeLevel } from "./trade-levels.ts";

/** What a marker's card needs to print a fill: the quote coin, both coins' decimals, and USD rates. */
export type MarkerUnits = Readonly<{
  quoteSymbol: string;
  quoteDecimals: number | null;
  memeDecimals: number | null;
  /** USD per quote coin, for a trade's dollar size. */
  tradeUsd: string | null;
  /** The coins in circulation: a dollar price times it is the market cap, the chart's own scale. */
  circulating: number | null;
}>;

export const NO_UNITS: MarkerUnits = { quoteSymbol: "", quoteDecimals: null, memeDecimals: null, tradeUsd: null, circulating: null };
export const MarkerUnitsContext = createContext<MarkerUnits>(NO_UNITS);

/** One fill as a card prints it: its dollar size, its size in the quote coin, and the market cap it traded at. */
export type TradeFigures = Readonly<{ usd: number | null; quote: string | null; cap: string | null }>;

/**
 * A fill's figures from its atoms. `usd` is its dollar size as it traded; without one the quote coin's price now stands
 * in. The cap is those dollars per coin times today's supply in circulation, the scale the chart's market-cap axis uses,
 * so the card and the marker's height agree. Any figure the inputs cannot give is null and the card says so.
 */
export function tradeFigures(quote: bigint | null | undefined, meme: bigint | null | undefined, usd: number | null | undefined, units: MarkerUnits): TradeFigures {
  const { quoteDecimals, memeDecimals, tradeUsd, circulating, quoteSymbol } = units;
  const amount = quote != null && quote > 0n && quoteDecimals !== null ? compactFigure(quote.toString(), quoteDecimals) : null;
  let dollars = usd ?? null;
  if (dollars === null && quote != null && quoteDecimals !== null && tradeUsd) {
    const value = Number(shiftDecimal(quote.toString(), -quoteDecimals)) * Number(tradeUsd);
    dollars = Number.isFinite(value) ? value : null;
  }
  const cap = dollars && meme && memeDecimals !== null && circulating
    ? readableUsd(numberDecimal(dollars / Number(shiftDecimal(meme.toString(), -memeDecimals)) * circulating)) : null;
  return { usd: dollars, quote: amount ? `${amount} ${quoteSymbol}`.trim() : null, cap };
}

type Mark = NonNullable<TradeLevel["marks"]>[number];

/**
 * Trader-group marks carry each fill's atoms but not its wallet. A fill on the trade tape with the same time and the
 * same atoms on both sides is the same fill, so its wallet is the tape row's actor; any other mark keeps none.
 */
export function attachTraders(levels: readonly TradeLevel[], rows: readonly ActivityRow[]): TradeLevel[] {
  if (!rows.length) return [...levels];
  const byTime = new Map<number, ActivityRow[]>();
  for (const row of rows) {
    if (!row.actor) continue;
    const list = byTime.get(row.timestampMs) ?? [];
    list.push(row);
    byTime.set(row.timestampMs, list);
  }
  return levels.map(level => !level.marks?.length ? level : {
    ...level,
    marks: level.marks.map((mark): Mark => {
      if (mark.trader || mark.quote == null || mark.meme == null) return mark;
      const row = byTime.get(mark.timestampMs)?.find(candidate => candidate.amounts.quote === mark.quote && candidate.amounts.meme === mark.meme
        && (candidate.kind.endsWith("_buy") ? "buy" : "sell") === level.side);
      return row?.actor ? { ...mark, trader: row.actor } : mark;
    }),
  });
}

/**
 * The marks that clear the size filter, each with its card figures, and the keys of the fills left off. A level whose
 * marks were all hidden keeps its average line: the size filter thins markers, not averages.
 */
export function sizedLevels(levels: readonly TradeLevel[], min: MinTradeSize, units: MarkerUnits) {
  const hidden: string[] = [];
  const shown = levels.map(level => !level.marks?.length ? level : {
    ...level,
    marks: level.marks.flatMap((mark): Mark[] => {
      const detail = tradeFigures(mark.quote, mark.meme, mark.usd, units);
      if (clearsMinimum({ usd: detail.usd, side: level.side }, min)) return [{ ...mark, detail }];
      hidden.push(hiddenKey(mark.timestampMs, level.side, mark.quote));
      return [];
    }),
  });
  return { levels: shown, hidden };
}
