import { addExact, divideExact, exactDecimal, exactText, multiplyExact, subtractExact, type Exact } from "@blast/core/web/exact-amount.ts";
import type { SellReturn, TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { isHalf } from "#web/components/blast-ui/blocks/coin/people.ts";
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

/** What a part of the sentence gives away, beyond the trade itself: how much they hold, or what the trade made them. */
type Tells = "holding" | "result";
/** `word` says it; `note` is the quieter second part, coloured when it is a gain or a loss. */
export type TradeDid = Readonly<{ word: string; tells?: Tells; note: string | null; noteTells?: Tells; tone?: "up" | "down" }>;

/**
 * The parts a viewer may read. `hidden`: it is the viewer's own and their amounts are hidden, so neither part that gives
 * something away. `named`: the row carries the name of somebody who does not show their portfolio, so not what they hold.
 */
export function didShown(did: TradeDid | null, { hidden, named }: Readonly<{ hidden: boolean; named: boolean }>): Readonly<{ word: string | null; note: string | null }> {
  const may = (tells: Tells | undefined) => !tells || (!hidden && (tells === "result" || !named));
  return { word: did && may(did.tells) ? did.word : null, note: did && may(did.noteTells) ? did.note : null };
}

type Fill = Readonly<{ usd: Exact | null; coins: Exact | null }>;

function soldWord(bps: number | null) {
  if (bps === null) return "Sold some";
  if (isHalf(bps)) return "Sold half";
  if (bps < 100) return "Sold under 1%";
  // Rounded down: a wallet that still holds never reads as sold out.
  return "Sold " + Math.min(99, Math.floor(bps / 100)) + "%";
}

/** What is left, at the price this trade was filled at. */
function holds(held: Exact | null, { usd, coins }: Fill): string | null {
  const worth = held?.n && usd && coins?.n ? divideExact(multiplyExact(held, usd), coins) : null;
  return worth && "holds " + readableUsd(exactText(worth));
}

function gain(gainUsd: string | null, usd: Exact | null): Pick<TradeDid, "note" | "tone"> {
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
  if (note === "1×") return { word: "Sold at cost", tells: "result", note: null };
  const [word, tone] = note.startsWith("−") ? ["Sold at a loss", "down"] as const : ["Sold at a gain", "up"] as const;
  return { word, tells: "result", note, noteTells: "result", tone };
}

export function tradeDid(facts: TradeFacts | null | undefined, fill: Fill, sold?: SellReturn): TradeDid | null {
  switch (facts?.action) {
    case "first_buy": return { word: "First buy", note: null };
    case "buy_more": return { word: "Bought more", note: holds(facts.held, fill), noteTells: "holding" };
    case "buy_back": return { word: "Bought back", note: holds(facts.held, fill), noteTells: "holding" };
    case "sell_part": return { word: soldWord(facts.soldBps), tells: "holding", note: holds(facts.held, fill), noteTells: "holding" };
    // The indexer calls it all with up to a hundredth left. What is left is there, so it was not all.
    case "sell_all": if (facts.held?.n) return { word: soldWord(facts.soldBps), tells: "holding", note: holds(facts.held, fill), noteTells: "holding" }; return { word: "Sold all", tells: "holding", ...gain(facts.gainUsd, fill.usd), noteTells: "result" };
    default: return returned(sold);
  }
}

/** Somebody known here only by the trade: what they hold is not told under that name. */
export const namedByTrade = (profile: TraderProfile | null, own: boolean) => profile !== null && !profile.sharesPortfolio && !own;
