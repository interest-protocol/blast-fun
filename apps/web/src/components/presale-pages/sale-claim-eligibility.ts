import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

type Sale = SocialPresaleDetail["presale"];
type Position = NonNullable<SocialPresaleViewerEntry["mine"]>;

// refund_atoms describes a completed payment. A pending refund can exist even with zero tokens.
export function hasOverflowClaim(sale: Sale, mine: Position) {
  return mine.claim_wallet_participated !== false && !mine.claim_wallet_claimed
    && BigInt(sale.raised_atoms) > BigInt(sale.target_atoms);
}

function hasPendingAllocation(sale: Sale, mine: Position) {
  if (mine.claimed || mine.claim_wallet_claimed || mine.claim_wallet_participated === false) return false;
  return mine.claimable_tokens === "0" ? hasOverflowClaim(sale, mine) : BigInt(mine.claimable_tokens ?? "0") > 0n;
}

/** Whether a launched sale still owes the viewer: a first claim, one another of their wallets must make, or tokens left in their vesting schedule. */
export function hasSaleDue(sale: Sale, mine: SocialPresaleViewerEntry["mine"]) {
  if (!mine) return false;
  if (mine.buyer_vesting) return mine.buyer_vesting.remaining !== "0";
  return hasPendingAllocation(sale, mine) || (!mine.claimed && mine.claim_wallet_participated === false);
}
