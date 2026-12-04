import { SELL_PRESETS, sellPresetAmount } from "#web/components/social/trade/trade-ticket.ts";
import type { TradeDraft } from "#web/components/social/trade/trade-ticket.ts";
import { compareExact } from "@blast/core/web/exact-amount.ts";
import {
  DEFAULT_TRADE_PRESETS,
  TRADE_PRESET_MAX_CHARS,
  tradePresetProblem,
  type TradePresetProblem,
  type TradePresets,
} from "@blast/core/web/contracts/settings.ts";
import { amountInAtoms, presetDraft, typedUsd, type TradeFacts } from "./trade-model";

/**
 * The amount presets as the workspace's panels use them. The amounts
 * themselves, their rules and their defaults belong to the account's settings
 * contract; this device's copy lives in
 * `social/trade/trade-preset-amounts.ts`.
 */
export type { TradePresets };
export { DEFAULT_TRADE_PRESETS, TRADE_PRESET_MAX_CHARS };
export {
  readTradePresets,
  TRADE_PRESETS_KEY,
  tradePresetLabel,
  validateTradePresets,
} from "#web/components/social/trade/trade-preset-amounts.ts";

export const TRADE_PRESET_SLOTS = [1, 2, 3, 4] as const;

/** The default sell row is the swap's own preset percents, so both offer the same amounts. */
if (DEFAULT_TRADE_PRESETS.sell.join() !== SELL_PRESETS.map(([value]) => value).join()) {
  throw new Error("DEFAULT_TRADE_PRESETS.sell must match SELL_PRESETS.");
}

/** The line under a preset's field, from the contract's rule; null when the value is valid. */
const PRESET_PROBLEMS: Readonly<Record<TradePresetProblem, string>> = {
  empty: "Enter a value",
  "not-a-number": "Number or max",
  "too-many-decimals": "Max 2 decimals",
  "too-large": "Too large",
  "not-above-zero": "Above 0",
  "above-100": "Up to 100",
};

/** What is wrong with one preset, in a few words for the line under its field; null when it is valid. */
export function tradePresetError(side: "buy" | "sell", value: string): string | null {
  const problem = tradePresetProblem(side, value);
  return problem === null ? null : PRESET_PROBLEMS[problem];
}

export function tradePresetDraft(side: "buy" | "sell", value: string, facts: TradeFacts): TradeDraft | null {
  if (side === "buy") return presetDraft(value, side, facts);
  if (facts.held === null || facts.held <= 0n || facts.decimals === null) return null;
  return { side, ...sellPresetAmount(value, { atoms: facts.held, decimals: facts.decimals }) };
}

export function isTradePresetSelected(draft: TradeDraft, value: string, facts: TradeFacts) {
  if (draft.side === "buy") {
    if (value === "max") return draft.mode === "all";
    return draft.mode === "typed" && compareExact(typedUsd(draft.typed), typedUsd(value)) === 0;
  }
  const selected = tradePresetDraft("sell", value, facts);
  if (!selected || draft.unit !== "token") return false;
  const atoms = amountInAtoms(selected, facts);
  return atoms !== null && atoms > 0n && atoms === amountInAtoms(draft, facts);
}
