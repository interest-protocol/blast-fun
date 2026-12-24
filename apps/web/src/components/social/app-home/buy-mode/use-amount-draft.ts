import { useState } from "react";

import { customPresetAmount } from "#web/components/blast-ui/blocks/home/quick-preset.ts";

/** What the trader is typing as the amount in Blast mode's bar, null while nobody does. It goes when the bar goes. */
export function useAmountDraft(on: boolean) {
  const [draft, setDraft] = useState<string | null>(null);
  if (!on && draft !== null) setDraft(null);
  /** Typed, but no amount: a click then buys nothing. */
  const blank = on && draft !== null && customPresetAmount(draft) === null;
  return { draft, onDraft: setDraft, blank };
}
