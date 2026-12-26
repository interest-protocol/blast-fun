/*
 * One market event of each kind as the live pill shows it, with the marks Home uses, for the phone
 * ticker's and the desktop header's examples.
 */
import { hintWords, type TickerHintKind, type TickerHintView } from "./ticker-hint.ts";

function hint(kind: TickerHintKind, tier: number, symbol: string, gold = false): TickerHintView {
  return {
    id: `${kind}-${symbol}`, kind, tier, gold, ...hintWords(kind, tier),
    coin: { symbol, name: symbol, href: `#${symbol.toLowerCase()}`, logo: null, toneKey: symbol },
  };
}

/** Strongest first: bonded, a big launch, 90% and 50% bonded, a market cap mark, a buy rush, a volume spike. */
export const EXAMPLE_HINTS: readonly TickerHintView[] = [
  hint("bonded", 10_000, "QSUI", true),
  hint("launch", 1_240, "NOGAS"),
  hint("bonding", 9_000, "JOEY", true),
  hint("bonding", 5_000, "X69"),
  hint("cap", 25_000, "MANIFEST"),
  hint("rush", 10, "BOD"),
  hint("volume", 1_000, "SWARM"),
];

/** Worst case: a 32-character ticker on the longest phrase. */
export const WORST_HINT: TickerHintView = hint("volume", 25_000, "GIGACHADSUPERCYCLE2026EDITIONMAX");
