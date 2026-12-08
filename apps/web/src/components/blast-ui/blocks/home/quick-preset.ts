/**
 * A one-tap Quick buy preset: a share of the pay coin held ("25%") and the amount it writes in, or
 * null while the balance is unread or empty (shown, not pickable). Jose, 2026-11-28: trade presets
 * are shares of the balance, on the phone sheet and the desktop popover alike.
 */
export type QuickPreset = Readonly<{ label: string; amount: string | null }>;

/** A preset's spoken name ("25% of your SUI, 35.025 SUI"); the amount stays unsaid while it is unknown or amounts are hidden. */
export function presetSaid(preset: QuickPreset, coin: string, amountsHidden = false): string {
  return preset.amount === null || amountsHidden ? `${preset.label} of your ${coin}` : `${preset.label} of your ${coin}, ${preset.amount} ${coin}`;
}
