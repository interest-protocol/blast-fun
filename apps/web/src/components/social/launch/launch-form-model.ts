import { launchPriceSource } from "@blast/core/modules/social/launch/quote-price.ts";
import { sumBps, type LaunchDraft, type LaunchIssue, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import { amountsUnpriced, launchStore, shownIssue, type LaunchState } from "./launch-store";

/** What every launch field needs: the draft's state, its issues and the rules behind them. */
export type Form = Readonly<{ state: LaunchState; issues: readonly LaunchIssue[]; rules: LaunchRules }>;

export const shown = (form: Form, path: string) => shownIssue(form.state, form.issues, path);

/** One field's change, applied to the draft the store holds. */
export const edit = (change: Partial<LaunchDraft>) => launchStore.edit((draft) => ({ ...draft, ...change }));

/** Where amounts filled in this session came from. A saved draft may contain the creator's own figures. */
export function launchAmountsFact({ state }: Form, unit: string): FormFact | null {
  if (amountsUnpriced(state)) return { label: "Both amounts", value: `Set them in ${unit}`, tone: "warn" };
  const suggestion = state.suggestedQuote;
  if (suggestion?.type !== state.draft.quote_type) return null;
  switch (launchPriceSource(state.draft.quote_type)) {
    case "pool": return suggestion.atMinimum
      ? { label: "Raise target", value: "The 500 SUI minimum" }
      : { label: "Amounts from", value: `The live ${unit} price` };
    case "par": return { label: "Amounts from", value: `$1 per ${unit}` };
    case "pyth": return { label: "Amounts from", value: `The Pyth ${unit} price` };
  }
}

/** Everything that takes a share of the supply. Over 100% cannot launch; what is left under it is locked forever. */
export function supplyTotalBps(draft: LaunchDraft, rules: Pick<LaunchRules, "protocol_meme_bps">): number {
  return draft.curve_bps + draft.pool_bps + rules.protocol_meme_bps + sumBps(draft.recipients);
}
