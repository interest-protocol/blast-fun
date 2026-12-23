/*
 * A market event as Home's live pill says it (desktop header and phone ticker): the event's icon,
 * the coin, then one short phrase whose figure carries the event's colour. Read in a second:
 * the icon says what kind of news, the ticker says which coin, the figure says how much.
 */
import type { OpeningCoin } from "../../opening-coin.ts";
import { compactNumber } from "./dollar-text.ts";

export type TickerHintKind = "bonded" | "bonding" | "launch" | "cap" | "rush" | "volume";

export type TickerHintView = Readonly<{
  /** The event's own id: a new id rolls the pill in once and flashes it. */
  id: string;
  expiresAt?: number;
  kind: TickerHintKind;
  /** The mark crossed: bps for bonding, buys for a rush, dollars otherwise. */
  tier: number;
  /** Bonding, 90% bonded and $1M market cap flash gold, as the rows' rings do; the rest green. */
  gold: boolean;
  coin: Readonly<{ symbol: string; name: string; href: string; logo: string | null; toneKey?: string; kind?: OpeningCoin["kind"] }>;
  /** Words between the ticker and the figure ("is", "hit"); empty for none. */
  before: string;
  /** The figure, in the event's colour ("90%", "$1.2K", "10 buys"). */
  figure: string;
  /** Words after the figure ("bonded", "in 5m"); empty for none. */
  after: string;
}>;

/** Whole dollars short, two significant figures: 1234 → "$1.2K", 50000 → "$50K". */
function dollars(value: number): string {
  return `$${compactNumber(Number(value.toPrecision(2)))}`;
}

/** The phrase for one event (`tier` is the mark crossed: bps, buys or dollars). */
export function hintWords(kind: TickerHintKind, tier: number): Pick<TickerHintView, "before" | "figure" | "after"> {
  switch (kind) {
    case "bonded": return { before: "just", figure: "bonded", after: "" };
    case "bonding": return { before: "is", figure: `${Math.round(tier / 100)}%`, after: "bonded" };
    case "launch": return { before: "launched,", figure: dollars(tier), after: "traded" };
    case "cap": return { before: "hit", figure: dollars(tier), after: "market cap" };
    case "rush": return { before: "", figure: `${tier} buys`, after: "in 5m" };
    case "volume": return { before: "", figure: dollars(tier), after: "volume in 5m" };
  }
}

/** The whole line as one sentence, for the link's accessible name. */
export function hintSentence(hint: Pick<TickerHintView, "coin" | "before" | "figure" | "after">): string {
  return [hint.coin.symbol, hint.before, hint.figure, hint.after].filter(Boolean).join(" ");
}
