import type { Share, WalletLaunchReward } from "#web/modules/launchpad-contract/browser-rewards.ts";

import { launchClaimTarget } from "../claim/claims";

type LedgerShare = Readonly<{ meme: Share; quote: Share }>;

/** Nothing left to claim from a ledger. Kept outside components: the React Compiler can't read bigint literals. */
export function settled(share: LedgerShare): boolean {
  return share.meme.outstanding === 0n && share.quote.outstanding === 0n;
}

/** Both ledgers as one: before and after migration add up, as a trader reads their fees. Kept outside components for the bigint sums. */
export function combined(row: WalletLaunchReward): LedgerShare {
  const add = (a: Share, b: Share | undefined): Share => b ? { accrued: a.accrued + b.accrued, claimed: a.claimed + b.claimed, outstanding: a.outstanding + b.outstanding } : a;
  return { meme: add(row.curve.meme, row.vault?.meme), quote: add(row.curve.quote, row.vault?.quote) };
}

/**
 * The one claim a launch row makes: when the vault holds fees, both ledgers in one transaction
 * (the server builds it from the ledgers that hold fees); otherwise the curve's alone, which needs
 * no vault. `claimed` is the claimed `meme:quote` of what it takes, so a confirmed claim is seen
 * once it is indexed.
 */
export function rowClaimTarget(row: WalletLaunchReward, name: string) {
  const both = row.vault !== null && !settled(row.vault);
  const share = both ? combined(row) : row.curve;
  return launchClaimTarget({ launchId: row.launchId, name }, { kind: both ? "claim_launch_all_fees" : "claim_launch_fees", claimed: `${share.meme.claimed}:${share.quote.claimed}` });
}
