import type { MePresalePosition } from "@blast/core/web/contracts/profile-page.ts";
import type { ClaimKind } from "./claims";
import type { Claims } from "./use-claims";

/** The same presale can owe independent deliveries to two linked wallets. */
export function walletClaims(claims: Claims, address?: string | null): Claims {
  if (address === undefined) return claims;
  if (!address) return {
    ...claims,
    supports: kind => kind !== "claim_tokens" && kind !== "claim_refund" && claims.supports(kind),
    run: target => {
      if (target.kind !== "claim_tokens" && target.kind !== "claim_refund") claims.run(target);
    },
  };
  const scoped = (key: string) => key.startsWith("tokens:") || key.startsWith("refund:") ? key + ":" + address : key;
  return {
    ...claims,
    view: (key, claimed, received) => claims.view(scoped(key), claimed, received),
    run: target => {
      const key = scoped(target.key);
      claims.run(key === target.key ? target : { ...target, key, expectedWallet: address });
    },
  };
}

/** A confirmed execution wins over stale reads. */
export function claimDone(claims: Claims, id: string, kind: Exclude<ClaimKind, "claim_vesting">): boolean {
  return claims.view(`${kind === "claim_tokens" ? "tokens" : "refund"}:${id}`).state === "done";
}

export function projectClaimPosition(position: MePresalePosition, claims: Claims): MePresalePosition {
  const kind = position.presale.status === "cancelled" ? "claim_refund" : "claim_tokens";
  // The pre-claim row may contain zero placeholders; delivered amounts are still unknown.
  return position.status === "claimable" && claimDone(claims, position.presale.presale_id, kind)
    ? { ...position, status: "delivered", claimed_tokens: null, value_usd: null }
    : position;
}
