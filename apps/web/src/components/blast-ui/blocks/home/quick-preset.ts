/**
 * A one-tap Quick buy preset: a share of the pay coin held ("25%") and the amount it writes in, or
 * null while the balance is unread or empty (shown, not pickable). Jose, 2026-11-28: trade presets
 * are shares of the balance, on the phone sheet and the desktop popover alike.
 */
export type QuickPreset = Readonly<{ label: string; amount: string | null }>;

/** A preset's spoken name ("25% of your SUI, 35.025 SUI"; the last is "Max, all your SUI, 140.1 SUI"); the amount stays unsaid while it is unknown or amounts are hidden. */
export function presetSaid(preset: QuickPreset, coin: string, amountsHidden = false): string {
  const share = preset.label === "Max" ? `Max, all your ${coin}` : `${preset.label} of your ${coin}`;
  return preset.amount === null || amountsHidden ? share : `${share}, ${preset.amount} ${coin}`;
}

const QUICK_AMOUNT = /^(?=.*[1-9])\d{1,9}(\.\d{1,6})?$/;
const GROUPED_AMOUNT = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/;

/** A positive amount that can be saved as a Quick buy preset. */
export function isQuickAmount(value: string): boolean {
  return QUICK_AMOUNT.test(value);
}

/**
 * The amount a buy would spend with `draft` in the field, for whoever saves it and whoever says what it costs; null for
 * "2.", which is on its way to 2.5: saved now, it would come back as "2" under the caret.
 */
export const quickAmount = (draft: string): string | null => (draft.trim().endsWith(".") ? null : customPresetAmount(draft));

/** Read whole groups such as `1,000` and decimal commas such as `2,5` without rounding or truncating. */
export function customPresetAmount(draft: string): string | null {
  const text = draft.trim();
  const pointed = GROUPED_AMOUNT.test(text) ? text.replaceAll(",", "") : text.replace(/^(\d*),(\d+)$/, "$1.$2");
  const amount = pointed.replace(/^\./, "0.").replace(/^(\d+)\.$/, "$1");
  return isQuickAmount(amount) ? amount.replace(/^0+(?=\d)/, "") : null;
}
