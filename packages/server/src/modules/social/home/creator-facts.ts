import { liveCoinSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsUrlSchema, type AppHomeCreator, type AppHomeMadeFor } from "@blast/core/modules/social/contracts/app-home.ts";
import { coinDevsOfSql } from "@blast/core/modules/social/read-model/naming.ts";

import { optionalSource, optionalWithinBudget } from "../optional-source.ts";
import { LAUNCH_ROLES } from "./launch-roles.ts";
import { X_HANDLE, xFollowersEnabled, xFollowersOf, xHandlesOf } from "./x-followers.ts";

export type CreatorRow = Readonly<{
  coin_type: string;
  creator: string;
  launches: number;
  graduated: number;
  callsign: string | null;
  x_handle: string | null;
  avatar_url: string | null;
  account_id: string | null;
  /** No wallet holds the coin's fee cap yet (`coins.creator` is null): its fees wait for an X or a Blast account. */
  unclaimed: boolean;
}>;

/**
 * The verified X id of each account, as `social_account_identities` picks the
 * handle: the Mission Control profile's when the account extends one, and none
 * when the account hides its X (its follower count would name it). Read on
 * the primary: the replica role cannot read `mission_control_profiles`.
 */
export const X_IDS_SQL = `SELECT a.account_id::text AS account_id,
    CASE WHEN a.profile_id IS NULL THEN a.x_subject ELSE p.x_subject END AS x_subject
  FROM social_accounts a LEFT JOIN mission_control_profiles p ON p.profile_id = a.profile_id
  WHERE a.account_id = ANY($1::uuid[]) AND a.privacy = 'public' AND a.sharing_since IS NOT NULL AND NOT a.hide_x`;

// The curve a coin launched on: `coins.pool_key` moves to the DEX pool after graduation.
const ORIGINAL_CURVE_SQL = `JOIN LATERAL (
  SELECT p.created_at_ms, p.lifecycle FROM chain_read_v1.pools p
  WHERE p.coin_type = c.coin_type AND p.venue = 'blast_curve'
  ORDER BY p.created_checkpoint, p.pool_key LIMIT 1
) curve ON true`;

/**
 * Each requested coin's dev now, the coins that wallet launched before this one (graduated = the curve
 * `migrated`), and the public member the wallet names. One round for the page:
 * - the dev is `launch_roles.dev`, the wallet every other Dev figure of the coin is about. While no wallet holds the
 *   fee cap (`unclaimed`) that is the launcher: right for fees kept on the launcher's own Blast account, wrong for a
 *   coin made for an X account, which only `readMadeForCounts` can tell apart;
 * - a launch belongs to the wallet that sent it (`coins.launcher`), so receiving a fee cap adds none. Each distinct
 *   dev's launches are read once from the `coins_launcher` index, and one window pass counts them for every
 *   requested coin (no per-coin scan). They include every Blast launch, listed on Home or not;
 * - the wallet is named as every dev of a coin is (`coinDevsOfSql`): by its
 *   public member now, also when the wallet was linked after the launch.
 */
const CREATORS_SQL = `SELECT creators.* FROM (
  WITH requested AS MATERIALIZED (
    SELECT c.coin_type, r.dev AS creator, c.creator IS NULL AS unclaimed, curve.created_at_ms
    FROM chain_read_v1.coins c JOIN ${LAUNCH_ROLES} r ON r.coin_type = c.coin_type ${ORIGINAL_CURVE_SQL}
    WHERE c.coin_type = ANY($1::text[]) AND r.dev IS NOT NULL AND ${liveCoinSql("c.coin_type")}
  ),
  timeline AS (
    SELECT NULL AS coin_type, c.launcher AS wallet, curve.created_at_ms, 1 AS launch, (curve.lifecycle = 'migrated')::int AS graduated
    FROM chain_read_v1.coins c ${ORIGINAL_CURVE_SQL}
    WHERE ${liveCoinSql("c.coin_type")} AND c.launcher = ANY(ARRAY(SELECT DISTINCT r.creator FROM requested r))
    UNION ALL
    SELECT r.coin_type, r.creator, r.created_at_ms, 0, 0 FROM requested r
  ),
  launched AS MATERIALIZED (
    SELECT t.coin_type, sum(t.launch) OVER earlier AS launches, sum(t.graduated) OVER earlier AS graduated
    FROM timeline t
    WINDOW earlier AS (PARTITION BY t.wallet ORDER BY t.created_at_ms RANGE BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
  ),
  named AS MATERIALIZED (
    ${coinDevsOfSql("ARRAY(SELECT DISTINCT r.creator FROM requested r)")}
  )
  SELECT r.coin_type, r.creator, r.unclaimed,
         coalesce(l.launches, 0)::int AS launches, coalesce(l.graduated, 0)::int AS graduated,
         n.account_id, i.callsign, i.x_handle, i.avatar_url
  FROM requested r
  LEFT JOIN launched l ON l.coin_type = r.coin_type
  LEFT JOIN named n ON n.address = r.creator
  LEFT JOIN social_account_identities i ON i.account_id = n.account_id
) AS creators`;
assertChainReadThroughViews(CREATORS_SQL);

const SUI_ADDRESS = /^0x[0-9a-f]{64}$/;

/** The row's creator as the response carries it; a field the schema would refuse is left out, not the row. */
export function creatorOf(row: Omit<CreatorRow, "unclaimed">, followers: number | null): AppHomeCreator {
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
 * The page coins' creators by coin type, and which of those coins no wallet has claimed (a creator the
 * response schema would refuse is left out, so it cannot fail the board's parse). Follower counts come from the
 * process's daily X cache (`x-followers.ts`): never a call on this path, so a
 * slow or failed X read never holds the page. Without the primary, or if its
 * read fails, creators show without followers.
 */
export async function readAppHomeCreators(
  db: Readonly<{ replica: ReadableDatabase; primary?: ReadableDatabase }>,
  coinTypes: readonly string[],
): Promise<Readonly<{ creators: ReadonlyMap<string, AppHomeCreator>; unclaimed: ReadonlySet<string> }>> {
  if (coinTypes.length === 0) return { creators: new Map(), unclaimed: new Set() };
  const { rows } = await db.replica.read<CreatorRow>(CREATORS_SQL, [[...new Set(coinTypes)]]);
  const accounts = [...new Set(rows.flatMap((row) => (row.account_id ? [row.account_id] : [])))];
  const { primary } = db;
  const xIds = accounts.length === 0 || !primary || !xFollowersEnabled() ? [] : await optionalSource("app_home_creator_x_ids",
    async () => (await primary.read<{ account_id: string; x_subject: string | null }>(X_IDS_SQL, [accounts])).rows, []);
  const xIdOf = new Map(xIds.flatMap((row) => (row.x_subject ? [[row.account_id, row.x_subject] as const] : [])));
  const followers = xFollowersOf([...xIdOf.values()]);
  const creators = new Map(rows.filter((row) => SUI_ADDRESS.test(row.creator)).map((row) => {
    const xId = row.account_id ? xIdOf.get(row.account_id) : undefined;
    return [row.coin_type, creatorOf(row, xId === undefined ? null : followers.get(xId) ?? null)];
  }));
  return { creators, unclaimed: new Set(rows.flatMap((row) => (row.unclaimed ? [row.coin_type] : []))) };
}

/**
 * The most launches read per X account: bounds the read, so an account's
 * earlier-launch count tops out near here (a page holding several of the
 * account's later coins can add those few on top).
 */
const MADE_FOR_PER_ACCOUNT = 200;

/**
 * The requested published launches made for an X account, plus each such
 * account's earliest published launches (at most `MADE_FOR_PER_ACCOUNT`, walked
 * on `social_launch_drafts_creator_x_subject_idx`), so each requested coin's
 * earlier launches can be counted. A coin whose launch was cut off before its
 * draft was marked published comes back with no account: made for one, but not
 * proven here. Read on the primary: the replica role cannot read `social_launch_drafts`.
 */
const MADE_FOR_SQL = `SELECT made.* FROM (
  WITH requested AS MATERIALIZED (
    SELECT r.coin_type, r.creator_x_subject AS x_subject FROM social_launch_drafts r
    WHERE r.published_launch_id = ANY($1::text[]) AND r.creator_x_subject IS NOT NULL
  )
  SELECT requested.coin_type, requested.x_subject FROM requested
  UNION
  SELECT d.coin_type, s.x_subject FROM (SELECT DISTINCT requested.x_subject FROM requested) s
  CROSS JOIN LATERAL (
    SELECT e.coin_type FROM social_launch_drafts e
    WHERE e.creator_x_subject = s.x_subject AND e.published_launch_id IS NOT NULL
    ORDER BY e.published_at LIMIT ${MADE_FOR_PER_ACCOUNT}
  ) d
  UNION
  SELECT p.coin_type, NULL::text FROM social_launch_drafts p
  WHERE p.coin_type = ANY($2::text[]) AND p.published_launch_id IS NULL AND p.creator_x_commitment IS NOT NULL
) AS made`;

/**
 * Of the requested coins, those still without a creator wallet (their X
 * account has not claimed them), each with the count of its X account's
 * launches with a pool before it (graduated = that pool `migrated`), counted
 * the way `CREATORS_SQL` counts a wallet's.
 */
const MADE_FOR_COUNTS_SQL = `SELECT counted.* FROM (
  WITH made AS MATERIALIZED (
    SELECT m.coin_type, m.x_subject, c.creator, c.created_at_ms, p.pool_key, p.lifecycle
    FROM unnest($1::text[], $2::text[]) AS m(coin_type, x_subject)
    JOIN chain_read_v1.coins c ON c.coin_type = m.coin_type
    LEFT JOIN chain_read_v1.pools p ON p.pool_key = c.pool_key
    WHERE ${liveCoinSql("c.coin_type")}
  ),
  launched AS MATERIALIZED (
    SELECT made.coin_type, made.x_subject, made.creator,
           count(made.pool_key) OVER earlier AS launches,
           count(made.pool_key) FILTER (WHERE made.lifecycle = 'migrated') OVER earlier AS graduated
    FROM made
    WINDOW earlier AS (PARTITION BY made.x_subject ORDER BY made.created_at_ms RANGE BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
  )
  SELECT l.coin_type, l.x_subject,
         LEAST(l.launches, ${MADE_FOR_PER_ACCOUNT})::int AS launches,
         LEAST(l.graduated, ${MADE_FOR_PER_ACCOUNT})::int AS graduated
  FROM launched l WHERE l.coin_type = ANY($3::text[]) AND l.creator IS NULL
  ORDER BY l.x_subject NULLS FIRST
) AS counted`;
assertChainReadThroughViews(MADE_FOR_COUNTS_SQL);

/** The primary's share of a read: past it, unclaimed coins show no creator line. */
const MADE_FOR_BUDGET_MS = 1_000;

/** A page coin launched for an X account and not yet claimed, with that account's earlier launches. */
export type MadeForCount = Readonly<{ coin_type: string; x_subject: string | null; launches: number; graduated: number }>;

/**
 * The page coins launched for an X account while no wallet has claimed them
 * (`coins.creator` is null), with the account's earlier launches. The drafts
 * read runs on the primary within the budget; past it, or without the
 * primary, the answer is null: no coin is known to be made for an account or not.
 */
export async function readMadeForCounts(
  db: Readonly<{ replica: ReadableDatabase; primary?: ReadableDatabase }>,
  coins: readonly Readonly<{ coin_type: string; launch_id: string | null }>[],
): Promise<readonly MadeForCount[] | null> {
  const launchIds = [...new Set(coins.flatMap((coin) => (coin.launch_id === null ? [] : [coin.launch_id])))];
  const { primary } = db;
  if (launchIds.length === 0) return [];
  if (!primary) return null;
  type MadeRow = { coin_type: string; x_subject: string | null };
  const made = await optionalWithinBudget("app_home_made_for", async () => (await primary.read<MadeRow>(MADE_FOR_SQL, [launchIds, coins.map((coin) => coin.coin_type)])).rows,
    MADE_FOR_BUDGET_MS, null);
  if (!made) return null;
  const madeTypes = new Set(made.map((row) => row.coin_type));
  const requested = [...new Set(coins.map((coin) => coin.coin_type))].filter((coinType) => madeTypes.has(coinType));
  if (requested.length === 0) return [];
  const { rows } = await db.replica.read<MadeForCount>(MADE_FOR_COUNTS_SQL,
    [made.map((row) => row.coin_type), made.map((row) => row.x_subject), requested]);
  return rows;
}

/**
 * The X account each page coin was launched for, by coin type, while no
 * wallet has claimed it (once claimed, the wallet creator shows instead).
 * The handle and followers come from the process's X cache
 * (`x-followers.ts`), never a call on this path: a coin whose handle is not
 * cached yet has no line (null), never the raw X id. Null instead of the map when nobody could tell
 * which coins were made for an account (`readMadeForCounts`).
 */
export async function readAppHomeMadeFor(
  db: Readonly<{ replica: ReadableDatabase; primary?: ReadableDatabase }>,
  coins: readonly Readonly<{ coin_type: string; launch_id: string | null }>[],
): Promise<ReadonlyMap<string, AppHomeMadeFor | null> | null> {
  const rows = await readMadeForCounts(db, coins);
  if (!rows) return null;
  if (!xFollowersEnabled()) return new Map(rows.map((row) => [row.coin_type, null]));
  const subjects = [...new Set(rows.flatMap((row) => row.x_subject ?? []))];
  const handles = xHandlesOf(subjects);
  const followers = xFollowersOf(subjects);
  return new Map(rows.map((row) => {
    const handle = row.x_subject && handles.get(row.x_subject);
    return [row.coin_type, row.x_subject && handle && X_HANDLE.test(handle)
      ? { x_handle: handle, x_followers: followers.get(row.x_subject) ?? null, launches: row.launches, graduated: row.graduated }
      : null];
  }));
}

/**
 * A row's `creator` and `made_for`. A coin made for an X account names that account until it claims the coin; any
 * other coin names its dev. An unclaimed coin is one or the other, so while the account read is missing it says neither.
 */
export function creatorLineOf(
  coinType: string,
  devs: Awaited<ReturnType<typeof readAppHomeCreators>> | null,
  madeFor: Awaited<ReturnType<typeof readAppHomeMadeFor>>,
): Readonly<{ creator?: AppHomeCreator | null; made_for?: AppHomeMadeFor }> {
  const account = madeFor?.get(coinType);
  if (account !== undefined) return { ...(devs && { creator: null }), ...(account && { made_for: account }) };
  if (!devs || (!madeFor && devs.unclaimed.has(coinType))) return {};
  return { creator: devs.creators.get(coinType) ?? null };
}
