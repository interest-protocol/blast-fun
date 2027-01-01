import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinDevsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { liveCoinSql } from "@blast/core/modules/social/read-model/test-markets.ts";

import { X_IDS_SQL } from "../home/creator-facts.ts";
import { LAUNCH_ROLES } from "../home/launch-roles.ts";

/** At most this many coins are looked at for each of the two kinds, the newest first. */
const MOST_COINS = 1_000;

/** The public accounts that name the devs of the newest coins. Home names no dev on the given ones: those wait for an X account. */
const DEV_ACCOUNTS_SQL = `SELECT devs.account_id, devs.newest_ms FROM (
  WITH newest AS MATERIALIZED (
    SELECT r.dev, c.created_at_ms FROM chain_read_v1.coins c JOIN ${LAUNCH_ROLES} r ON r.coin_type = c.coin_type
    WHERE r.dev IS NOT NULL AND c.coin_type <> ALL($1::text[]) AND ${liveCoinSql("c.coin_type")}
    ORDER BY c.created_at_ms DESC LIMIT ${MOST_COINS}
  ),
  named AS MATERIALIZED (${coinDevsOfSql("ARRAY(SELECT DISTINCT n.dev FROM newest n)")})
  SELECT named.account_id::text AS account_id, max(newest.created_at_ms) AS newest_ms
  FROM newest JOIN named ON named.address = newest.dev GROUP BY named.account_id
) AS devs`;
assertChainReadThroughViews(DEV_ACCOUNTS_SQL);

/** Launches made for an X account: without one while the draft is not marked published, as Home reads it. The replica role cannot read this table. */
const MADE_FOR_SQL = `(SELECT d.coin_type, d.creator_x_subject AS x_subject FROM social_launch_drafts d
  WHERE d.published_launch_id IS NOT NULL AND d.creator_x_subject IS NOT NULL
  ORDER BY d.published_at DESC LIMIT ${MOST_COINS})
  UNION ALL
  (SELECT p.coin_type, NULL::text FROM social_launch_drafts p
  WHERE p.coin_type IS NOT NULL AND p.published_launch_id IS NULL AND p.creator_x_commitment IS NOT NULL
  ORDER BY p.updated_at DESC LIMIT ${MOST_COINS})`;

/** Once a wallet has claimed such a coin, Home names that wallet and not the account. */
const UNCLAIMED_SQL = `SELECT c.coin_type, c.created_at_ms FROM chain_read_v1.coins c WHERE c.coin_type = ANY($1::text[]) AND c.creator IS NULL AND ${liveCoinSql("c.coin_type")}`;
assertChainReadThroughViews(UNCLAIMED_SQL);

/** The X ids whose followers Home can show (`home/creator-facts.ts`): of the accounts that unclaimed coins were made for, and of public devs who don't hide their X. Newest coins first. */
export async function readHomeXIds({ replica, primary }: Readonly<{ replica: ReadableDatabase; primary: ReadableDatabase }>): Promise<readonly string[]> {
  const { rows: made } = await primary.read<{ coin_type: string; x_subject: string | null }>(MADE_FOR_SQL);
  const { rows: open } = await replica.read<{ coin_type: string; created_at_ms: string }>(UNCLAIMED_SQL, [made.map((row) => row.coin_type)]);
  const { rows: devs } = await replica.read<{ account_id: string; newest_ms: string }>(DEV_ACCOUNTS_SQL, [open.map((row) => row.coin_type)]);
  const { rows: linked } = await primary.read<{ account_id: string; x_subject: string | null }>(X_IDS_SQL, [devs.map((row) => row.account_id)]);
  const createdAt = new Map(open.map((row) => [row.coin_type, Number(row.created_at_ms)]));
  const xIdOf = new Map(linked.map((row) => [row.account_id, row.x_subject]));
  const named = [
    ...made.map((row) => ({ xId: row.x_subject, atMs: createdAt.get(row.coin_type) })),
    ...devs.map((row) => ({ xId: xIdOf.get(row.account_id), atMs: Number(row.newest_ms) })),
  ].flatMap(({ xId, atMs }) => (xId && atMs !== undefined ? [{ xId, atMs }] : []));
  return [...new Set(named.sort((a, b) => b.atMs - a.atMs).map(({ xId }) => xId))];
}
