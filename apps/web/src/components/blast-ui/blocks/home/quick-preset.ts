/**
 * A one-tap Quick buy preset: a share of the pay coin held ("25%") and the amount it writes in, or
 * null while the balance is unread or empty (shown, not pickable). Jose, 2026-11-28: trade presets
 * are shares of the balance, on the phone sheet and the desktop popover alike.
 */
export type QuickPreset = Readonly<{ label: string; amount: string | null }>;
