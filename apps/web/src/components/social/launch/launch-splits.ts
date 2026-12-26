import type { AllocationPortion } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { launchSplit, poolQuoteBps, sumBps, type LaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";

/** The three splits of a launch as the ring draws them, the same while they are typed and on Review. */
export const poolFeePortions = (draft: LaunchDraft): readonly AllocationPortion[] => [
  { key: "creator", name: "Creator", tone: "other", bps: draft.creator_fee_bps },
  { key: "holders", name: "Holders", tone: "public", bps: draft.holders_fee_bps },
  { key: "lp", name: "Auto LP", tone: "pool", bps: draft.auto_lp_fee_bps },
  { key: "burn", name: "Burn", tone: "other", bps: draft.burn_fee_bps },
  { key: "wallets", name: "Wallets", tone: "other", bps: sumBps(draft.fee_recipients) },
];

export const launchRaisePortions = (rules: LaunchRules): readonly AllocationPortion[] => [
  { key: "pool", name: "Pool", tone: "pool", bps: poolQuoteBps(rules) },
  { key: "blast", name: "Blast", tone: "blast", bps: rules.protocol_quote_bps },
];

export function supplyPortions(draft: LaunchDraft, rules: LaunchRules): readonly AllocationPortion[] {
  const split = launchSplit(draft, rules);
  return [
    { key: "curve", name: "Curve", tone: "public", bps: split.curve_bps },
    { key: "pool", name: "Pool", tone: "pool", bps: split.pool_bps },
    { key: "team", name: "Team", label: "Team wallets", tone: "other", bps: split.allocated_bps },
    { key: "locked", name: "Locked", label: "Locked forever", tone: "other", bps: split.unallocated_bps },
    { key: "blast", name: "Blast", tone: "blast", bps: split.protocol_bps },
  ];
}
