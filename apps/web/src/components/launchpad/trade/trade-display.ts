import type { AmountPick, QuickPercents } from "#web/components/blast-ui/preset-prefs.ts";
import { sellPresetAtoms, typedPreset } from "#web/components/social/trade/trade-ticket.ts";
import { amtExact } from "@blast/core/web/exact-amount.ts";
import { parseFormattedAtomic } from "./amount.ts";
import type { QuoteAsset } from "./quote-asset.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";

/** Only compact amounts with known units; transaction/review values stay exact. A guaranteed minimum is rounded down ("floor"), never above what is signed. */
export function compactTradeText(text: string, asset: Readonly<{ symbol: string; decimals: number; quote: QuoteAsset }> | null, below1?: "floor"): string {
  if (!asset || asset.symbol === asset.quote.symbol) return text;
  return text.replace(/(\d[\d,]*(?:\.\d+)?) ([^\s;,]+)/g, (match, raw: string, unit: string) => {
    const decimals = unit === asset.symbol ? asset.decimals : unit === asset.quote.symbol ? asset.quote.decimals : null;
    if (decimals === null) return match;
    const atoms = parseFormattedAtomic(raw, decimals);
    return atoms === null ? match : `${amtExact({ n: atoms, scale: decimals }, below1)} ${unit}`;
  });
}

/** Preserve Max's exact atoms, including balances beyond the typed field's display precision. */
export function tradePresetAmount(preset: AmountPick, balance: bigint, decimals: number): string {
  const coin = { atoms: balance, decimals };
  return atomsGrouped(sellPresetAtoms(preset, coin), decimals);
}

/** The share of the balance a typed amount is, if it is one of the presets. */
export function pickedTradePreset(typed: string, balance: bigint | null, decimals: number | null, percents: QuickPercents): AmountPick | null {
  if (balance === null || decimals === null) return null;
  const parse = (text: string) => parseFormattedAtomic(text, decimals);
  return typedPreset(typed, parse, (preset) => tradePresetAmount(preset, balance, decimals), percents);
}

