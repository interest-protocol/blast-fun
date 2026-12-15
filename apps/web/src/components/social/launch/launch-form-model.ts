import { launchPriceSource } from "@blast/core/modules/social/launch/quote-price.ts";
import type { LaunchDraft, LaunchIssue, LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { amountsUnpriced, launchStore, shownIssue, type LaunchState } from "./launch-store";

/** What every launch field needs: the draft's state, its issues and the rules behind them. */
export type Form = Readonly<{ state: LaunchState; issues: readonly LaunchIssue[]; rules: LaunchRules }>;

export const shown = (form: Form, path: string) => shownIssue(form.state, form.issues, path);

/** One field's change, applied to the draft the store holds. */
export const edit = (change: Partial<LaunchDraft>) => launchStore.edit((draft) => ({ ...draft, ...change }));

/** Only label amounts filled in this session. A saved draft may contain the creator's own figures. */
export function launchAmountsNote({ state }: Form, unit: string) {
  if (amountsUnpriced(state)) return `Set both amounts in ${unit}.`;
  const suggestion = state.suggestedQuote;
  if (suggestion?.type !== state.draft.quote_type) return null;
  switch (launchPriceSource(state.draft.quote_type)) {
    case "pool": return suggestion.atMinimum
      ? "The 500 SUI minimum applies."
      : `Higher of spot and the 3-day median, with a ${suggestion.discountPct}% buffer for price swings.`;
    case "par": return `Based on $1 per ${unit}.`;
    case "pyth": return `Based on the Pyth price for ${unit}.`;
  }
}
