// What a page needs of `rewards.ts` without building its checks: names, paths, limits and plain figures.

/**
 * Holder rewards (OA-45, OA-46): `GET /api/social/me/rewards?limit=&cursor=&presale=`
 * (schema `schemas/rewards-page.schema.json`), the caller's own payouts from
 * each launched coin's trading fees. Owner only: there is no public read.
 *
 * - Signed in with an account (`409 account_required` without one), bucket
 *   `social_read`, read on the primary, `private, no-store`. The wallets are
 *   the account's (`social_wallet_owners`, as `/me/portfolio` reads them); no
 *   parameter names an account or a wallet.
 * - Only sales the web shows (`read-model/chain-presales.ts`
 *   `SHOWN_PRESALES`: a sale whose coin or quote metadata blast-infra has not
 *   seen has no amount to draw); blast-infra's view already leaves out the
 *   excluded test-package sales.
 * - `payouts`: blast-infra's `chain_read_v1.vault_reward_payouts` rows
 *   whose `beneficiary` is one of those wallets, newest first, one keyset
 *   page at a time on the chain position `(checkpoint, tx_slot, event_slot)`
 *   (`limit` 1 to 50, default 20; `cursor` from the previous page). With
 *   `presale`, only that sale's. Each payout is only what the chain says:
 *   its sale, round, amounts, time, digest and who sent the claim
 *   (`relayed_by`); `self_claimed` is true when that sender is one of the
 *   account's own wallets (otherwise the rewards relayer delivered it).
 * - `coins`: on a first page without `presale` (no `cursor`), one entry per
 *   sale that paid the account or still owes it, latest payout first:
 *   the sale's coin (`chain_read_v1.presales`), how many payouts and what they added up to,
 *   the native published round count (`chain_read_v1.vault_rounds`,
 *   null when it has none for the sale), and `waiting`. On any other page it
 *   is null.
 * - `waiting`: unpaid positive daily allocations, grouped as `next` (queued
 *   for automatic delivery) or `unpayable` (delivery failed and the holder
 *   claims it). Native paid/closed facts and deadlines suppress finished
 *   allocations. Null when nothing waits or the reader is unavailable.
 * - Amounts are atoms as decimal strings; `round_number` is the chain's
 *   (a vault's first round is 0).
 */
export const SOCIAL_REWARDS_ROUTE = "GET /api/social/me/rewards";
export const SOCIAL_REWARDS_PATH = "/api/social/me/rewards";
export const SOCIAL_REWARDS_PAGE_DEFAULT = 20;
export const SOCIAL_REWARDS_PAGE_MAX = 50;

/** The path one page is read from. */
export function socialRewardsPath(
  query: Readonly<{
    currentUsd?: boolean;
    limit?: number;
    cursor?: string | null;
    presale?: string | null;
    vault?: string | null;
  }> = {},
): string {
  const params = new URLSearchParams();
  if (query.currentUsd) params.set("valuation", "current");
  if (query.vault) params.set("vault", query.vault);
  if (query.presale) params.set("presale", query.presale);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.cursor) params.set("cursor", query.cursor);
  const search = params.toString();
  return search ? `${SOCIAL_REWARDS_PATH}?${search}` : SOCIAL_REWARDS_PATH;
}

/** A source id identifies its presale or standalone vault; keep UI attribution unambiguous. */
export function rewardSourceMatches(value: { presale_id: string | null; source_id?: string; vault_id?: string }): boolean {
  return value.presale_id === null
    ? value.source_id === value.vault_id
    : value.source_id === undefined || value.source_id === value.presale_id;
}
