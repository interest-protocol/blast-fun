import type { AllocationPortion } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { pctText } from "@blast/core/lib/format.ts";
import { draftTerms } from "@blast/core/modules/social/create/model.ts";

import type { CreateState } from "./create-store";

/** The three splits of a presale as the ring draws them, the same while they are typed and on Review. */
type Split = Pick<CreateState, "draft" | "fees">;

const recipients = (rows: readonly Readonly<{ label: string; bps: number; self?: boolean }>[]): readonly AllocationPortion[] =>
  rows.map(({ label, bps, self }, index) => ({ key: `recipient-${index}`, name: self ? "You" : label.trim() || `Recipient ${index + 1}`, tone: "other", bps }));

export const tokenPortions = ({ draft, fees }: Split): readonly AllocationPortion[] => [
  { key: "buyers", name: "Buyers", label: "Presale buyers", tone: "public", bps: draft.buyers_bps },
  { key: "pool", name: "Pool", label: "Liquidity pool", tone: "pool", bps: draft.pool_bps },
  ...recipients(draft.token_recipients),
  { key: "blast", name: "Blast", tone: "blast", bps: fees.token_bps },
];

export const raisePortions = ({ draft, fees }: Split): readonly AllocationPortion[] => [
  { key: "pool", name: "Pool", label: "Liquidity pool", tone: "pool", bps: Math.max(0, draftTerms(draft, fees).lpBps) },
  ...recipients(draft.raise_recipients),
  { key: "blast", name: "Blast", tone: "blast", bps: fees.raise_bps },
];

/** The trading fees that Blast's own fee leaves. */
export const feePortions = ({ draft }: Pick<CreateState, "draft">): readonly AllocationPortion[] => [
  { key: "holders", name: "Holders", tone: "public", bps: draft.holders_bps },
  ...recipients(draft.fee_recipients),
];

/** A folded split's two shares, so a creator sees Blast's cut and their own before publishing. The ring inside names every share. */
export const tokenSplitValue = ({ draft, fees }: Split) => `Buyers ${pctText(draft.buyers_bps)}, Blast ${pctText(fees.token_bps)}`;

export const raiseSplitValue = ({ draft, fees }: Split) => `Pool ${pctText(Math.max(0, draftTerms(draft, fees).lpBps))}, Blast ${pctText(fees.raise_bps)}`;

export function feeSplitValue({ draft }: Pick<CreateState, "draft">) {
  const self = draft.fee_recipients.find((row) => row.self);
  return `Holders ${pctText(draft.holders_bps)}${self ? `, you ${pctText(self.bps)}` : ""}`;
}
