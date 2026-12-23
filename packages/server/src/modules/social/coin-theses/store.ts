import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { COIN_THESES_PER_ACCOUNT_DAY, type CoinThesisSharedStamp, type CoinThesisStamp } from "@blast/core/modules/social/contracts/coin-theses.ts";
import type { IdentityRow } from "@blast/server/modules/social/home/aggregate.ts";

/** A shared position as the row keeps it. Migration 0223 holds it whole or absent. */
type StampColumns = Readonly<{
  eligibility: CoinThesisSharedStamp["eligibility"];
  wallets_digest: string;
  as_of_checkpoint: string;
  as_of_ms: string;
  balance_atoms: string;
  decimals: number;
  supply_atoms: string | null;
  price_usd: string | null;
  basis_complete: boolean;
  avg_entry_usd: string | null;
  bought_usd: string | null;
  sold_usd: string | null;
  realized_usd: string | null;
}>;

/** A thesis row with its author's public identity, as the list reads it. `balance_atoms` is null without a position. */
export type ThesisRow = IdentityRow & Readonly<{
  thesis_id: string;
  text: string;
  created_ms: string;
  earlier_count?: number;
}> & (StampColumns | Readonly<{ balance_atoms: null }>);

const THESIS_COLUMNS = `t.thesis_id::text, t.author_account_id::text AS account_id, t.text,
    (extract(epoch FROM t.created_at) * 1000)::bigint::text AS created_ms,
    t.eligibility, t.wallets_digest, t.as_of_checkpoint::text, t.as_of_ms::text, t.balance_atoms::text, t.decimals::int,
    t.supply_atoms::text, trim_scale(t.price_usd)::text AS price_usd, t.basis_complete, trim_scale(t.avg_entry_usd)::text AS avg_entry_usd,
    t.bought_usd::text, t.sold_usd::text, t.realized_usd::text,
    i.callsign, i.display_name, i.avatar_url, i.x_handle, i.verified`;

/** Live authors with a callsign: a closed account leaves the list, and no row is shown under a wallet address. */
const AUTHOR_JOIN = `JOIN social_accounts a ON a.account_id = t.author_account_id AND a.deleted_at IS NULL
  JOIN social_account_identities i ON i.account_id = t.author_account_id AND i.callsign IS NOT NULL`;

/** Newest first, as `social_coin_theses_coin_idx` orders a coin's active rows. */
const ORDER = "ORDER BY t.created_at DESC, t.thesis_id LIMIT $2";
const createdAt = (param: string) => `('epoch'::timestamptz + ${param}::bigint * interval '1 millisecond')`;
const before = (ms: string, id: string) => `AND (t.created_at < ${createdAt(ms)} OR (t.created_at = ${createdAt(ms)} AND t.thesis_id > ${id}::uuid))`;

/**
 * $1 coin, $2 limit (and $3, $4 the cursor): one row per author, their newest active thesis on the coin. The
 * walk is the coin index newest first; a row stays only when no newer active row by its author exists
 * (`social_coin_theses_author_idx`). `earlier_count` counts the author's other active theses on the coin.
 */
function newestPerAuthorSql(cursor: boolean): string {
  return `SELECT ${THESIS_COLUMNS},
    (SELECT count(*) - 1 FROM social_coin_theses e
      WHERE e.author_account_id = t.author_account_id AND e.coin_type = t.coin_type AND e.state = 'active')::int AS earlier_count
  FROM social_coin_theses t
  ${AUTHOR_JOIN}
  WHERE t.coin_type = $1 AND t.state = 'active' ${cursor ? before("$3", "$4") : ""}
    AND NOT EXISTS (
      SELECT 1 FROM social_coin_theses n
      WHERE n.author_account_id = t.author_account_id AND n.coin_type = t.coin_type AND n.state = 'active'
        AND (n.created_at > t.created_at OR (n.created_at = t.created_at AND n.thesis_id < t.thesis_id)))
  ${ORDER}`;
}

/** $1 coin, $2 limit, $3 the author's callsign (and $4, $5 the cursor): that author's active theses on the coin. */
function authorThesesSql(cursor: boolean): string {
  return `SELECT ${THESIS_COLUMNS}
  FROM social_coin_theses t
  ${AUTHOR_JOIN}
  WHERE t.author_account_id = (SELECT account_id FROM social_account_identities WHERE callsign = $3)
    AND t.coin_type = $1 AND t.state = 'active' ${cursor ? before("$4", "$5") : ""}
  ${ORDER}`;
}

export type ThesesQuery = Readonly<{ coin: string; author: string | null; before: Readonly<{ ms: string; id: string }> | null; limit: number }>;

export async function readThesisRows(db: ReadableDatabase, query: ThesesQuery): Promise<readonly ThesisRow[]> {
  const cursor = query.before ? [query.before.ms, query.before.id] : [];
  const { rows } = query.author === null
    ? await db.read<ThesisRow>(newestPerAuthorSql(query.before !== null), [query.coin, query.limit, ...cursor])
    : await db.read<ThesisRow>(authorThesesSql(query.before !== null), [query.coin, query.limit, query.author, ...cursor]);
  return rows;
}

/**
 * Every writer of a coin's theses takes the author's lock on the coin, then the coin's: two posts by one author
 * cannot both pass the account cap, and two by anyone cannot both pass the coin cap. Always in this order.
 *
 * The capped insert relies on READ COMMITTED and on this statement running before the INSERT: the INSERT's own
 * snapshot, taken after the locks are held, sees every thesis committed by the previous holder. Never merge the two
 * statements or set an `isolationLevel` on the transaction.
 */
export const THESIS_LOCKS_SQL = `SELECT pg_advisory_xact_lock(hashtext('social_coin_thesis:' || $1::text || ':' || $2::text)),
  pg_advisory_xact_lock(hashtext('social_coin_thesis:' || $2::text))`;

/** The author's theses on the coin in the last 24 hours, any state (`social_coin_theses_author_idx`). */
const accountDaySql = (coin: string, author: string) => `SELECT count(*) FROM social_coin_theses
  WHERE author_account_id = ${author}::uuid AND coin_type = ${coin}::text AND created_at > now() - interval '24 hours'`;

/**
 * Inserts the thesis only while both caps hold, counted in the same statement: the author's theses on the coin
 * in the last 24 hours under $13, and the coin's active theses in
 * the last hour (`social_coin_theses_coin_idx`) under $14. Returns the row's time when stored, else nothing.
 */
export const THESIS_INSERT_SQL = `INSERT INTO social_coin_theses (thesis_id, coin_type, author_account_id, text, eligibility, wallets_digest,
    as_of_checkpoint, as_of_ms, balance_atoms, decimals, supply_atoms, price_usd, basis_complete)
  SELECT $1::uuid, $2::text, $3::uuid, $4::text, $5::text, $6::text, $7::bigint, $8::bigint, $9::numeric, $10::smallint, $11::numeric, $12::numeric, false
  WHERE (${accountDaySql("$2", "$3")}) < $13::int
    AND (SELECT count(*) FROM social_coin_theses
          WHERE coin_type = $2::text AND state = 'active' AND created_at > now() - interval '1 hour') < $14::int
  RETURNING (extract(epoch FROM created_at) * 1000)::bigint::text AS created_ms`;

/** $1 the coin, $2 the author: read only after a refusal, to tell which cap refused it. */
const ACCOUNT_DAY_COUNT_SQL = `SELECT (${accountDaySql("$1", "$2")})::int AS mine`;

export type ThesisInsert = Readonly<{
  thesisId: string;
  coinType: string;
  accountId: string;
  text: string;
  stamp: CoinThesisStamp;
  /** The stamped wallets' digest; null with a private stamp. */
  digest: string | null;
  perCoinHour: number;
}>;

/** The author as every reader sees them: the list's identity, without an X handle the author hides. */
export async function readThesisAuthor(social: ModuleTransaction<"social">, accountId: string): Promise<IdentityRow> {
  const { rows } = await social.read<IdentityRow>(`SELECT account_id::text, callsign, display_name, avatar_url, x_handle, verified
    FROM social_account_identities WHERE account_id = $1`, [accountId]);
  if (!rows[0]) throw new Error("The thesis author has no public identity.");
  return rows[0];
}

/** The stored row's time in ms, or which cap refused it. */
export async function insertThesis(social: ModuleTransaction<"social">, input: ThesisInsert): Promise<Readonly<{ created_ms: number } | { refused: "thesis_limit" | "coin_busy" }>> {
  await social.read(THESIS_LOCKS_SQL, [input.accountId, input.coinType]);
  // A private stamp stores no position at all (migration 0223).
  const stamp = input.stamp.position === "shared" ? input.stamp : null;
  const { rows } = await social.write<{ created_ms: string }>("social_coin_theses", THESIS_INSERT_SQL, [
    input.thesisId, input.coinType, input.accountId, input.text, stamp?.eligibility ?? null, input.digest,
    stamp?.as_of_checkpoint ?? null, stamp?.as_of_ms ?? null, stamp?.balance_atoms ?? null, stamp?.decimals ?? null,
    stamp?.supply_atoms ?? null, stamp?.price_usd ?? null,
    COIN_THESES_PER_ACCOUNT_DAY, input.perCoinHour,
  ]);
  if (rows[0]) return { created_ms: Number(rows[0].created_ms) };
  const mine = (await social.read<{ mine: number }>(ACCOUNT_DAY_COUNT_SQL, [input.coinType, input.accountId])).rows[0]!.mine;
  return { refused: mine >= COIN_THESES_PER_ACCOUNT_DAY ? "thesis_limit" : "coin_busy" };
}
