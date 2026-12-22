import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

type Sale = SocialPresaleDetail["presale"];
type Position = NonNullable<SocialPresaleViewerEntry["mine"]>;

/** What a commitment gets back above the target, as the contract pays it: its share of the overflow, rounded down. */
export function overflowRefund(sale: Sale, committed: string): bigint {
  const raised = BigInt(sale.raised_atoms);
  const target = BigInt(sale.target_atoms);
  return raised > target ? (BigInt(committed) * (raised - target)) / raised : 0n;
}

// refund_atoms describes a completed payment. A pending refund can exist even with zero tokens.
export function hasOverflowClaim(sale: Sale, mine: Position) {
  return mine.claim_wallet_participated !== false && !mine.claim_wallet_claimed
    && overflowRefund(sale, mine.claim_wallet_commitment_atoms ?? mine.commitment_atoms) > 0n;
}

/** Another linked wallet still has a claim: the one in use never backed the sale, has already claimed, or backed it with too little to be owed anything. */
export function owedToAnotherWallet(sale: Sale, mine: Position) {
  if (mine.claimed) return false;
  if (mine.claim_wallet_participated === false || mine.claim_wallet_claimed) return true;
  const own = mine.claim_wallet_commitment_atoms ?? mine.commitment_atoms;
  return mine.claimable_tokens === "0" && BigInt(mine.commitment_atoms) > BigInt(own) && !hasOverflowClaim(sale, mine);
}

/** Whether a launched sale still owes the viewer: a claim here or from another of their wallets, or tokens left in their vesting schedule. */
export function hasSaleDue(sale: Sale, mine: SocialPresaleViewerEntry["mine"]) {
  if (!mine) return false;
  if (owedToAnotherWallet(sale, mine)) return true;
  if (mine.buyer_vesting) return mine.buyer_vesting.remaining !== "0";
  if (mine.claimed) return false;
  return mine.claimable_tokens === "0" ? hasOverflowClaim(sale, mine) : BigInt(mine.claimable_tokens ?? "0") > 0n;
}
