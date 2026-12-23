import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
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

/** The quotes Blast has logos for, by the symbol the earnings read carries. */
export const PAY_COIN_TYPES: Readonly<Record<string, string>> = { SUI: SUI_COIN_TYPE, USDC: USDC_COIN_TYPE };
