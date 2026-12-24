import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";

import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";

import type { CommitSaleRead } from "./commit-view";

/*
 * What a presale promises, as rows: a name and one figure, never a sentence (Jose, 2026-12-24).
 */

/** When the tokens come. Buyer vesting starts at each buyer's own claim. Undefined: not read. */
export function unlockRows(vesting: NonNullable<CommitSaleRead["terms"]>["buyer_vesting"]): FormFact[] {
  if (vesting === undefined) return [{ label: "Tokens unlock", value: null }];
  if (vesting === null) return [{ label: "Tokens unlock", value: "At launch" }];
  const cliff = Number(vesting.cliff_ms);
  return [
    { label: "Tokens unlock", value: `Over ${vestingDurationText(Number(vesting.duration_ms))} from claim`, tone: "warn" },
    ...(cliff > 0 ? [{ label: "First tokens", value: `After ${vestingDurationText(cliff)}`, tone: "warn" as const }] : []),
  ];
}
