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

/** Another linked wallet still has a claim: the one in use never backed the sale, or has already claimed. */
export function owedToAnotherWallet(mine: Position) {
  return !mine.claimed && (mine.claim_wallet_participated === false || mine.claim_wallet_claimed === true);
}

/** Whether a launched sale still owes the viewer: a claim here or from another of their wallets, or tokens left in their vesting schedule. */
export function hasSaleDue(sale: Sale, mine: SocialPresaleViewerEntry["mine"]) {
  if (!mine) return false;
  if (owedToAnotherWallet(mine)) return true;
  if (mine.buyer_vesting) return mine.buyer_vesting.remaining !== "0";
  if (mine.claimed) return false;
  return mine.claimable_tokens === "0" ? hasOverflowClaim(sale, mine) : BigInt(mine.claimable_tokens ?? "0") > 0n;
}
