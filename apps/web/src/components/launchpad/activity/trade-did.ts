import { addExact, divideExact, exactDecimal, exactText, multiplyExact, subtractExact, type Exact } from "@blast/core/web/exact-amount.ts";
import type { SellReturn } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { sellReturnLabel } from "#web/components/blast-ui/sell-return.ts";
import { gainOver, readableUsd } from "#web/lib/market-format.ts";

/** What a trade was in its wallet's own history of the coin, as the indexer works it out. Every part is null until it is known. */
export type TradeFacts = Readonly<{
  action: "first_buy" | "buy_more" | "buy_back" | "sell_part" | "sell_all" | null;
  /** Sells: the part of the holding that was sold, in basis points. */
  soldBps: number | null;
  /** Whole coins held after the trade. */
  held: Exact | null;
  /** Sells: profit against the average cost, in dollars. */
  gainUsd: string | null;
}>;

/** `word` says it; `note` is the quieter second part, coloured when it is a gain or a loss. */
export type TradeDid = Readonly<{ word: string; note: string | null; tone?: "up" | "down" }>;

type Fill = Readonly<{ usd: Exact | null; coins: Exact | null }>;

function soldWord(bps: number | null) {
  if (bps === null) return "Sold some";
  if (bps >= 4_500 && bps <= 5_500) return "Sold half";
  if (bps < 100) return "Sold under 1%";
  // Rounded down: a wallet that still holds never reads as sold out.
  return "Sold " + Math.min(99, Math.floor(bps / 100)) + "%";
}

/** What is left, at the price this trade was filled at. */
function holds(held: Exact | null, { usd, coins }: Fill): string | null {
  const worth = held?.n && usd && coins?.n ? divideExact(multiplyExact(held, usd), coins) : null;
  return worth && "holds " + readableUsd(exactText(worth));
}

function gain(gainUsd: string | null, usd: Exact | null): Omit<TradeDid, "word"> {
  const move = exactDecimal(gainUsd?.replace(/^-/, ""));
  if (!move || !usd) return { note: null };
  const cost = gainUsd!.startsWith("-") ? addExact(usd, move) : subtractExact(usd, move);
  const over = cost && gainOver(usd, cost);
  if (!over) return { note: null };
  if (over.dir === "flat") return { note: "broke even" };
  return { note: (over.dir === "up" ? "+" : "−") + readableUsd(exactText(over.move)) + " (" + over.pct + ")", tone: over.dir };
}

/** A sell from a wallet whose whole history is not known still says what its coins returned. */
function returned(value: SellReturn | undefined): TradeDid | null {
  const note = sellReturnLabel(value);
  if (!note) return null;
  if (note === "1×") return { word: "Sold at cost", note: null };
  return note.startsWith("−") ? { word: "Sold at a loss", note, tone: "down" } : { word: "Sold at a gain", note, tone: "up" };
}

export function tradeDid(facts: TradeFacts | null | undefined, fill: Fill, sold?: SellReturn): TradeDid | null {
  switch (facts?.action) {
    case "first_buy": return { word: "First buy", note: null };
    case "buy_more": return { word: "Bought more", note: holds(facts.held, fill) };
    case "buy_back": return { word: "Bought back", note: holds(facts.held, fill) };
    case "sell_part": return { word: soldWord(facts.soldBps), note: holds(facts.held, fill) };
    case "sell_all": return { word: "Sold all", ...gain(facts.gainUsd, fill.usd) };
    default: return returned(sold);
  }
}
