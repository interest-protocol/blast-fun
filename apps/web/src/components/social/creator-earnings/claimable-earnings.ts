import type { CreatorEarningsRead } from "./use-creator-earnings";

/** How many creator earnings can be claimed now: collectible fees, launch leftovers and unlocked allocations. */
export function claimableEarnings(read: CreatorEarningsRead): number | undefined {
  if (read.status === "loading" || read.status === "off") return undefined;
  if (read.status === "error") return 0;
  const some = (value: string) => /[1-9]/.test(value);
  const fees = read.earnings.filter((row) => row.collect && row.collection_status === "ready" && (some(row.collect.meme) || some(row.collect.quote))).length;
  const leftovers = read.earnings.filter((row) => row.residuals && (some(row.residuals.meme) || some(row.residuals.quote))).length;
  return fees + leftovers + read.vestings.filter((row) => some(row.claimable)).length;
}
