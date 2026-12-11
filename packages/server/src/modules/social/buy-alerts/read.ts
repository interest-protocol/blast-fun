import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_FOLLOW_LIMIT } from "@blast/core/modules/social/contracts/follows.ts";
import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { namedWalletsSql } from "@blast/core/modules/social/read-model/naming.ts";

import { actorOf, type IdentityRow } from "@blast/server/modules/social/home/aggregate.ts";

/**
 * $1 viewer, $2 cap: the wallets the naming rule names now for the accounts the viewer
 * follows, each with the person it names, so a tab can name their trade as it lands.
 */
const FOLLOWING_WALLETS_SQL = `SELECT n.address, n.account_id, i.callsign, i.display_name, i.avatar_url, i.x_handle, i.verified
  FROM (${namedWalletsSql(`named_account.account_id IN (SELECT f.target_id::uuid FROM social_follows f
    WHERE f.follower_account_id = $1::uuid AND f.target_kind = 'account')`)}) n
  JOIN social_account_identities i ON i.account_id = n.account_id
  ORDER BY n.address LIMIT $2::int`;

assertChainReadThroughViews(FOLLOWING_WALLETS_SQL);

/** The followed wallets a tab names trades by, at most the follow limit, with the person behind each. */
export async function readFollowingWallets(db: ReadableDatabase, viewerAccountId: string): Promise<SocialFollowingWallets> {
  const { rows } = await db.read<IdentityRow & Readonly<{ address: string }>>(FOLLOWING_WALLETS_SQL, [viewerAccountId, SOCIAL_FOLLOW_LIMIT]);
  const named = new Map(rows.map((row) => [row.address, row] as const));
  const people: SocialFollowingWallets["people"] = [];
  for (const [address, row] of named) {
    const actor = actorOf({ account_id: row.account_id, wallet: address }, new Map([[row.account_id, row]]));
    // A wallet the naming rule names has an account with a callsign; one without names nobody.
    if (actor.type === "account") people.push({ wallet: address, actor });
  }
  return { wallets: [...named.keys()], people };
}
