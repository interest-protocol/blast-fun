import { withPresetPay, withPresetQuick } from "#web/components/blast-ui/preset-prefs.ts";
import type { PresetStore } from "#web/components/blast-ui/use-preset-prefs.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";

/**
 * What the Preset's three controls do to the shell's preset.
 *
 * Each one asks for a change against the prefs as they are when it lands, never against the copy this
 * render closed over. Two changes in one press therefore both hold, and a write that raced another
 * tab's is applied to theirs rather than silently undoing it. Passing a finished value instead of a
 * change is the fault the preset's own tests were written for, so these are exported and tested
 * together rather than left inline.
 */
export function presetHandlers(setQuick: PresetStore[1]) {
  return {
    onAmount: (amount: string) => setQuick((now) => withPresetQuick(now, { ...now, amount })),
    onPay: (coin: PayCoin) => setQuick((now) => withPresetPay(now, coin === "SUI" ? "sui" : "usdc")),
    onSlippage: (text: string) => setQuick((now) => withPresetQuick(now, { ...now, slippageBps: Math.round(Number(text) * 100) })),
  };
}
