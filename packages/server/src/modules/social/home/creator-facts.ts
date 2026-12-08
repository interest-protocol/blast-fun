import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsUrlSchema, type AppHomeCreator } from "@blast/core/modules/social/contracts/app-home.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";

import { optionalSource } from "../optional-source.ts";
import { xFollowersOf } from "./x-followers.ts";

export type CreatorRow = Readonly<{
  coin_type: string;
  creator: string;
  launches: number;
  graduated: number;
  callsign: string | null;
  x_handle: string | null;
  avatar_url: string | null;
  account_id: string | null;
}>;

/**
 * The verified X id of each account, as `social_account_identities` picks the
 * handle: the Mission Control profile's when the account extends one. Read on
 * the primary: the replica role cannot read `mission_control_profiles`.
 */
const X_IDS_SQL = `SELECT a.account_id::text AS account_id,
    CASE WHEN a.profile_id IS NULL THEN a.x_subject ELSE p.x_subject END AS x_subject
  FROM social_accounts a LEFT JOIN mission_control_profiles p ON p.profile_id = a.profile_id
  WHERE a.account_id = ANY($1::uuid[]) AND a.privacy = 'public' AND a.sharing_since IS NOT NULL`;

/** At most this many of a creator's launches are counted (ours: a bound on one wallet's work). */
export const CREATOR_LAUNCHES_SCAN = 1_000;

/**
 * Each requested coin's creator wallet, that wallet's launches before this
 * coin (graduated = its curve pool `migrated`), and the public member the
 * wallet names. One round for the page:
 * - creators from `coins` by key; each distinct creator's launches read once
 *   from the `coins_creator` index, newest `CREATOR_LAUNCHES_SCAN` of them;
 * - the name follows the naming rule (`read-model/naming.ts`): the wallet is
 *   named only if its member was public and sharing, and the wallet linked,
 *   by the coin's launch (`named_from_ms <= created_at_ms`), as feeds name it.
 *
 * `coins.creator` is the wallet the indexer credits with the launch (the
 * deployer, or the claimer once a launch's creator rights are claimed), and
 * the count includes every Blast launch of that wallet, listed on Home or not.
 */
const CREATORS_SQL = `SELECT creators.* FROM (
  WITH requested AS MATERIALIZED (
    SELECT c.coin_type, c.creator, c.created_at_ms FROM chain_read_v1.coins c
    WHERE c.coin_type = ANY($1::text[]) AND c.creator IS NOT NULL
  ),
  launched AS MATERIALIZED (
    SELECT k.creator, mine.created_at_ms, mine.graduated
    FROM (SELECT DISTINCT r.creator FROM requested r) k
    CROSS JOIN LATERAL (
      SELECT o.created_at_ms, (p.lifecycle = 'migrated') AS graduated
      FROM chain_read_v1.coins o JOIN chain_read_v1.pools p ON p.pool_key = o.pool_key
      WHERE o.creator = k.creator
      ORDER BY o.created_at_ms DESC LIMIT ${CREATOR_LAUNCHES_SCAN}
    ) mine
  ),
  named AS MATERIALIZED (
    SELECT n.address, n.account_id, n.named_from_ms
    FROM (${namedWalletsOfSql("ARRAY(SELECT DISTINCT r.creator FROM requested r)")}) n
  )
  SELECT r.coin_type, r.creator,
         count(l.created_at_ms)::int AS launches,
         count(l.created_at_ms) FILTER (WHERE l.graduated)::int AS graduated,
         n.account_id, i.callsign, i.x_handle, i.avatar_url
  FROM requested r
  LEFT JOIN launched l ON l.creator = r.creator AND l.created_at_ms < r.created_at_ms
  LEFT JOIN named n ON n.address = r.creator AND n.named_from_ms <= r.created_at_ms
  LEFT JOIN social_account_identities i ON i.account_id = n.account_id
  GROUP BY r.coin_type, r.creator, n.account_id, i.callsign, i.x_handle, i.avatar_url
) AS creators`;
assertChainReadThroughViews(CREATORS_SQL);

const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;
const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;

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
 * The page coins' creators by coin type (a creator the response schema
 * would refuse is left out, so it cannot fail the board's parse). Follower counts come from the
 * process's daily X cache (`x-followers.ts`): never a call on this path, so a
 * slow or failed X read never holds the page. Without the primary, or if its
 * read fails, creators show without followers.
 */
export async function readAppHomeCreators(
  db: Readonly<{ replica: ReadableDatabase; primary?: ReadableDatabase }>,
  coinTypes: readonly string[],
): Promise<ReadonlyMap<string, AppHomeCreator>> {
  if (coinTypes.length === 0) return new Map();
  const { rows } = await db.replica.read<CreatorRow>(CREATORS_SQL, [[...new Set(coinTypes)]]);
  const accounts = [...new Set(rows.flatMap((row) => (row.account_id ? [row.account_id] : [])))];
  const { primary } = db;
  const xIds = accounts.length === 0 || !primary ? [] : await optionalSource("app_home_creator_x_ids",
    async () => (await primary.read<{ account_id: string; x_subject: string | null }>(X_IDS_SQL, [accounts])).rows, []);
  const xIdOf = new Map(xIds.flatMap((row) => (row.x_subject ? [[row.account_id, row.x_subject] as const] : [])));
  const followers = xFollowersOf([...xIdOf.values()]);
  return new Map(rows.filter((row) => SUI_ADDRESS.test(row.creator)).map((row) => {
    const xId = row.account_id ? xIdOf.get(row.account_id) : undefined;
    return [row.coin_type, creatorOf(row, xId === undefined ? null : followers.get(xId) ?? null)];
  }));
}
