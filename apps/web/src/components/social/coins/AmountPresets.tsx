"use client";

import { Presets } from "#web/components/blast-ui/kit/Field.tsx";
import { SELL_PRESETS, type SellPreset } from "../trade/trade-ticket.ts";

const OPTIONS = SELL_PRESETS.map(([value, label]) => ({ value, label }));

/** The shares of what you pay with, at the end of a trade form's line. Without `onPick` they only hold their place while the form loads. */
export function AmountPresets({ selected = null, disabled = false, onPick }: Readonly<{
  selected?: SellPreset | null;
  disabled?: boolean;
  onPick?(preset: SellPreset): void;
}>) {
  return <Presets aria-label="Amount presets" disabled={disabled || !onPick} onPick={(preset) => onPick?.(preset)} options={OPTIONS} surface="toolbar" value={selected ?? undefined} />;
}
