import { claimCount, type ClaimCount } from "#web/components/blast-ui/blocks/profile/ClaimsSection.tsx";
import type { CreatorEarningsRead } from "./use-creator-earnings";

/** How many creator earnings can be claimed now: collectible fees, launch leftovers and unlocked allocations. */
export function claimableEarnings(read: CreatorEarningsRead): ClaimCount {
  if (read.status === "loading" || read.status === "off") return undefined;
  if (read.status === "error") return "unknown";
  const some = (value: string) => /[1-9]/.test(value);
  const fees = read.earnings.filter((row) => row.collect && row.collection_status === "ready" && (some(row.collect.meme) || some(row.collect.quote))).length;
  const leftovers = read.earnings.filter((row) => row.residuals && (some(row.residuals.meme) || some(row.residuals.quote))).length;
  const complete = !read.more && !read.refreshFailed && read.earnings.every((row) => row.collection_status !== "unavailable");
  return claimCount(fees + leftovers + read.vestings.filter((row) => some(row.claimable)).length, complete);
}
