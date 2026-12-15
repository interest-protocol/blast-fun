import { funding, type Budget } from "@blast/core/modules/robinhood/campaign.ts";

export type Stage = "prepare" | "dispatch" | "bridge" | "provide-liquidity" | "settle" | "monitor";
export type Receipt = "absent" | "pending" | "verified" | "conflict";
export type CampaignSnapshot = Readonly<{
  migrated: boolean;
  // Cumulative accepted donations, not a balance that drops during settlement.
  donated: bigint;
  budget: Budget;
  // Each receipt is scoped to the same Sui launch, coin type and destination.
  deployment: Receipt;
  dispatch: Receipt;
  bridge: Receipt;
  lockedPosition: Receipt;
  settlement: Receipt;
  // An unknown control path must block every money-moving operation.
  authority: "unknown" | "mutable" | "sealed";
}>;

const stages = [
  ["deployment", "prepare"],
  ["dispatch", "dispatch"],
  ["bridge", "bridge"],
  ["lockedPosition", "provide-liquidity"],
  ["settlement", "settle"],
] as const;

/** Read-only reconciliation. Pending includes an ambiguous broadcast. Never resubmit it. */
export function nextStep(snapshot: CampaignSnapshot): Stage | "wait" | "halt" {
  if (!snapshot.migrated) return "wait";
  const { authority } = snapshot;
  const receipts = stages.map(([key]) => snapshot[key]);
  if (receipts.includes("conflict") || authority === "mutable") return "halt";
  const gap = receipts.findIndex((value) => value !== "verified");
  if (gap >= 0 && receipts.slice(gap + 1).some((value) => value !== "absent")) return "halt";
  if (!funding(snapshot.budget, snapshot.donated).funded) return receipts.every((r) => r === "absent") ? "wait" : "halt";
  if (gap !== 0 && authority !== "sealed") return "wait";
  if (gap === -1) return "monitor";
  if (receipts[gap] !== "absent") return "wait";
  return stages[gap]![1];
}
