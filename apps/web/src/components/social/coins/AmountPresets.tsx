"use client";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { SELL_PRESETS, type SellPreset } from "../trade/trade-ticket.ts";
import styles from "./coins.module.css";

/** One amount button: the value a press fills in, and the words on it (`50` → `$50`, `max` → `Max`). */
export type AmountPresetOption = readonly [value: string, label: string];

/**
 * The amount buttons over a trade field. The options are the account's own
 * amounts wherever the reader has set them (`trade_presets` in the settings
 * contract); this component only draws them.
 */
export function PresetButtons({ options, selected = null, disabled, onPick }: Readonly<{
  options: readonly AmountPresetOption[];
  selected?: string | null;
  disabled: boolean;
  onPick(value: string): void;
}>) {
  return <div aria-label="Amount presets" className={styles.presets} role="group">
    {/* Keyed by slot: a reader may set the same amount in two slots. */}
    {options.map(([value, label], slot) => <Button aria-pressed={selected === value} className={styles.preset} disabled={disabled} key={slot} onClick={() => onPick(value)} size="sm" variant="ghost">{label}</Button>)}
  </div>;
}

/** The percent buttons of a sell: a quarter, a half, three quarters, everything. */
export function AmountPresets({ selected = null, disabled, onPick }: Readonly<{
  selected?: SellPreset | null;
  disabled: boolean;
  onPick(preset: SellPreset): void;
}>) {
  return <PresetButtons options={SELL_PRESETS} selected={selected} disabled={disabled} onPick={(value) => onPick(value as SellPreset)} />;
}
