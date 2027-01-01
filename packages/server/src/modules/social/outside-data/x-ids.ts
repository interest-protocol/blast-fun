import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { coinDevsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { liveCoinSql } from "@blast/core/modules/social/read-model/test-markets.ts";

import { X_IDS_SQL } from "../home/creator-facts.ts";
import { LAUNCH_ROLES } from "../home/launch-roles.ts";

/** Only the newest coins are looked at. */
const MOST_COINS = 2_000;

const NEWEST_SQL = `SELECT c.coin_type, c.creator IS NULL AS unclaimed, r.dev
  FROM chain_read_v1.coins c JOIN ${LAUNCH_ROLES} r ON r.coin_type = c.coin_type
  WHERE ${liveCoinSql("c.coin_type")} ORDER BY c.created_at_ms DESC LIMIT ${MOST_COINS}`;
assertChainReadThroughViews(NEWEST_SQL);

/** The coins made for an X account, as Home reads them: the account isn't proven while the draft is not marked published. The replica role cannot read this table. */
const MADE_FOR_SQL = `SELECT d.coin_type, CASE WHEN d.published_launch_id IS NOT NULL THEN d.creator_x_subject END AS x_subject
  FROM social_launch_drafts d WHERE d.coin_type = ANY($1::text[]) AND d.creator_x_commitment IS NOT NULL
  ORDER BY d.published_at NULLS FIRST`;

const DEVS_SQL = `SELECT devs.address, devs.account_id::text AS account_id FROM (${coinDevsOfSql("$1::text[]")}) AS devs`;

/**
 * The X ids whose followers Home can show, the newest coin's first. Each coin names one account, as `creatorLineOf`
 * picks it: the one it was made for until a wallet claims it, else its dev's when that is public.
 */
export async function readHomeXIds({ replica, primary }: Readonly<{ replica: ReadableDatabase; primary: ReadableDatabase }>): Promise<readonly string[]> {
  const { rows: coins } = await replica.read<{ coin_type: string; unclaimed: boolean; dev: string | null }>(NEWEST_SQL);
  const { rows: made } = await primary.read<{ coin_type: string; x_subject: string | null }>(MADE_FOR_SQL, [coins.filter((coin) => coin.unclaimed).map((coin) => coin.coin_type)]);
  const madeFor = new Map(made.map((row) => [row.coin_type, row.x_subject]));
  const devsOf = coins.filter((coin) => !madeFor.has(coin.coin_type)).flatMap((coin) => coin.dev ?? []);
  const { rows: devs } = await replica.read<{ address: string; account_id: string }>(DEVS_SQL, [[...new Set(devsOf)]]);
  const { rows: linked } = await primary.read<{ account_id: string; x_subject: string | null }>(X_IDS_SQL, [[...new Set(devs.map((row) => row.account_id))]]);
  const accountOf = new Map(devs.map((row) => [row.address, row.account_id]));
  const xIdOf = new Map(linked.map((row) => [row.account_id, row.x_subject]));
  const devXId = (dev: string | null) => xIdOf.get(accountOf.get(dev ?? "") ?? "");
  return [...new Set(coins.flatMap((coin) => (madeFor.has(coin.coin_type) ? madeFor.get(coin.coin_type) : devXId(coin.dev)) ?? []))];
}
