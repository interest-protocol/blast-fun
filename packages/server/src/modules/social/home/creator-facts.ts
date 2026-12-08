import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsUrlSchema, type AppHomeCreator } from "@blast/core/modules/social/contracts/app-home.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";

import { xFollowersOf } from "./x-followers.ts";

export type CreatorRow = Readonly<{
  coin_type: string;
  creator: string;
  launches: number;
  graduated: number;
  callsign: string | null;
  x_handle: string | null;
  avatar_url: string | null;
  x_subject: string | null;
}>;

/**
 * Each requested coin's creator wallet and that wallet's other Blast launches
 * (graduated = its curve migrated), plus the public member the wallet names.
 * One round for the whole page: the creators come from `coins` by key, their
 * launches from the `coins_creator` index, their names from
 * `namedWalletsOfSql` (public, sharing members only, as every Home name).
 */
const CREATORS_SQL = `
  WITH requested AS MATERIALIZED (
    SELECT c.coin_type, c.creator FROM chain_read_v1.coins c
    WHERE c.coin_type = ANY($1::text[]) AND c.creator IS NOT NULL
  ),
  named AS MATERIALIZED (
    SELECT n.address, n.account_id FROM (${namedWalletsOfSql("ARRAY(SELECT DISTINCT r.creator FROM requested r)")}) n
  )
  SELECT r.coin_type, r.creator, past.launches, past.graduated,
         i.callsign, i.x_handle, i.avatar_url, a.x_subject
  FROM requested r
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS launches, count(*) FILTER (WHERE p.lifecycle = 'migrated')::int AS graduated
    FROM chain_read_v1.coins o JOIN chain_read_v1.pools p ON p.pool_key = o.pool_key
    WHERE o.creator = r.creator AND o.coin_type <> r.coin_type
  ) past
  LEFT JOIN named n ON n.address = r.creator
  LEFT JOIN social_account_identities i ON i.account_id = n.account_id
  LEFT JOIN social_accounts a ON a.account_id = n.account_id`;
assertChainReadThroughViews(CREATORS_SQL);

const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

/** The row's creator as the response carries it; a field the schema would refuse is left out, not the row. */
export function creatorOf(row: CreatorRow, followers: number | null): AppHomeCreator {
  const handle = row.x_handle?.replace(/^@/, "") ?? null;
  return {
    address: row.creator,
    callsign: row.callsign && row.callsign.length <= 40 ? row.callsign : null,
    x_handle: handle && X_HANDLE.test(handle) ? handle : null,
    avatar_url: row.avatar_url && httpsUrlSchema.safeParse(row.avatar_url).success ? row.avatar_url : null,
    x_followers: followers,
    launches: row.launches,
    graduated: row.graduated,
  };
}

/**
 * The page coins' creators by coin type. Follower counts come from the
 * process's daily X cache (`x-followers.ts`): never a call on this path, so a
 * slow or failed X read never holds the page.
 */
export async function readAppHomeCreators(db: ReadableDatabase, coinTypes: readonly string[]): Promise<ReadonlyMap<string, AppHomeCreator>> {
  if (coinTypes.length === 0) return new Map();
  const { rows } = await db.read<CreatorRow>(CREATORS_SQL, [[...new Set(coinTypes)]]);
  const followers = xFollowersOf(rows.flatMap((row) => (row.x_subject ? [row.x_subject] : [])));
  return new Map(rows.map((row) => [row.coin_type, creatorOf(row, row.x_subject ? followers.get(row.x_subject) ?? null : null)]));
}
