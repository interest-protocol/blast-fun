import { suiPoolQuote, usdcPoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { CreatorEarning, CreatorVesting } from "@blast/core/web/contracts/creator-earnings.ts";

import type { ClaimTarget } from "../claim/claims";

function collectionReceipt(row: CreatorEarning): string {
  return `${row.received.meme}:${row.received.quote}`;
}

export function creatorTarget(row: CreatorEarning, kind: "collect_fees" | "claim_residuals"): ClaimTarget {
  return {
    key: `${kind}:${row.vault_id}`,
    kind,
    presaleId: row.presale_id,
    vaultId: row.vault_id,
    ...(kind === "collect_fees" ? { collection: { received: collectionReceipt(row) } } : {}),
    done: {
      title: kind === "collect_fees" ? "Creator fees claimed" : "Launch leftovers claimed",
      sub: `${row.name} · now in your wallet`,
    },
  };
}

/** A creator's vested allocation, claimed in place. */
export const allocationTarget = (row: CreatorVesting): ClaimTarget => ({
  key: `vesting:${row.schedule_id}`,
  kind: "claim_vesting",
  presaleId: row.presale_id,
  scheduleId: row.schedule_id,
  vesting: { claimed: row.claimed, claimable: row.claimable },
  done: { title: `Claimed your ${row.symbol}`, sub: `${row.name} · now in your wallet` },
});

/** The type of a quote Blast has a logo for, by the symbol the earnings read carries. */
export const quoteTypeOf = (symbol: string): string | undefined => [suiPoolQuote(), usdcPoolQuote()].find((quote) => quote.symbol === symbol)?.coinType;
