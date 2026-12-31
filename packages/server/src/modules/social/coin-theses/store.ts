import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { THESIS_EVERY_MS, type CoinThesisSharedStamp, type CoinThesisStamp } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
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

/** A thesis with its author's public identity, as the lists read it: they keep nobody's position. */
export type ThesisRow = IdentityRow & Readonly<{
  thesis_id: string;
  text: string;
  created_ms: string;
  earlier_count?: number;
}>;

/** Its position too, for the reads no cache keeps. `balance_atoms` is null without one. */
export type StampedThesisRow = ThesisRow & (StampColumns | Readonly<{ balance_atoms: null }>);

export const THESIS_COLUMNS = `t.thesis_id::text, t.author_account_id::text AS account_id, t.text,
    (extract(epoch FROM t.created_at) * 1000)::bigint::text AS created_ms,
    i.callsign, i.display_name, i.avatar_url, i.x_handle, i.verified`;
export const STAMP_COLUMNS = `t.eligibility, t.wallets_digest, t.as_of_checkpoint::text, t.as_of_ms::text, t.balance_atoms::text, t.decimals::int,
    t.supply_atoms::text, trim_scale(t.price_usd)::text AS price_usd, t.basis_complete, trim_scale(t.avg_entry_usd)::text AS avg_entry_usd,
    t.bought_usd::text, t.sold_usd::text, t.realized_usd::text`;

/** Live authors with a callsign: a closed account leaves the list, and no row is shown under a wallet address. */
export const AUTHOR_JOIN = `JOIN social_accounts a ON a.account_id = t.author_account_id AND a.deleted_at IS NULL
  JOIN social_account_identities i ON i.account_id = t.author_account_id AND i.callsign IS NOT NULL`;

/** Newest first, as `social_coin_theses_coin_idx` orders a coin's active rows. */
const ORDER = "ORDER BY t.created_at DESC, t.thesis_id LIMIT $2";
const createdAt = (param: string) => `('epoch'::timestamptz + ${param}::bigint * interval '1 millisecond')`;
export const beforeSql = (ms: string, id: string) => `(t.created_at < ${createdAt(ms)} OR (t.created_at = ${createdAt(ms)} AND t.thesis_id > ${id}::uuid))`;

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
  WHERE t.coin_type = $1 AND t.state = 'active' ${cursor ? `AND ${beforeSql("$3", "$4")}` : ""}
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
  WHERE t.author_account_id = (SELECT account_id FROM social_account_callsigns WHERE callsign = $3)
    AND t.coin_type = $1 AND t.state = 'active' ${cursor ? `AND ${beforeSql("$4", "$5")}` : ""}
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
 * Every writer of a thesis takes its author's lock, then the coin's: two posts by one author cannot both pass the
 * account's turn, and two by anyone cannot both pass the coin cap. Always in this order.
 *
 * The capped insert relies on READ COMMITTED and on this statement running before the INSERT: the INSERT's own
 * snapshot, taken after the locks are held, sees every thesis committed by the previous holder. Never merge the two
 * statements or set an `isolationLevel` on the transaction.
 */
export const THESIS_LOCKS_SQL = `SELECT pg_advisory_xact_lock(hashtext('social_thesis_author:' || $1::text)),
  pg_advisory_xact_lock(hashtext('social_coin_thesis:' || $2::text))`;

/** $1 an account: when its newest thesis, on any coin and in any state, stops holding back the next one; null is now. */
export const NEXT_THESIS_SQL = `SELECT (extract(epoch FROM t.created_at) * 1000)::bigint::text AS last_ms FROM social_coin_theses t
  WHERE t.author_account_id = $1::uuid AND t.created_at > now() - interval '${THESIS_EVERY_MS} milliseconds'
  ORDER BY t.created_at DESC LIMIT 1`;

/** When the account may post next, or null when it may now. */
export async function readNextThesisMs(db: Pick<ReadableDatabase, "read">, accountId: string): Promise<number | null> {
  const last = (await db.read<{ last_ms: string }>(NEXT_THESIS_SQL, [accountId])).rows[0];
  return last ? Number(last.last_ms) + THESIS_EVERY_MS : null;
}

/**
 * Inserts the thesis only while both limits hold, read in the same statement: no thesis by the author in the last
 * `THESIS_EVERY_MS` (`social_coin_theses_author_new_idx`), and the coin's active theses in the last hour
 * (`social_coin_theses_coin_idx`) under $15. Returns the row's time when stored, else nothing.
 */
export const THESIS_INSERT_SQL = `INSERT INTO social_coin_theses (thesis_id, coin_type, author_account_id, text, eligibility, wallets_digest,
    as_of_checkpoint, as_of_ms, balance_atoms, decimals, supply_atoms, price_usd, basis_complete, posted_price_usd, posted_market_cap_usd)
  SELECT $1::uuid, $2::text, $3::uuid, $4::text, $5::text, $6::text, $7::bigint, $8::bigint, $9::numeric, $10::smallint, $11::numeric, $12::numeric, false, $13::numeric, $14::numeric
  WHERE NOT EXISTS (SELECT 1 FROM social_coin_theses
          WHERE author_account_id = $3::uuid AND created_at > now() - interval '${THESIS_EVERY_MS} milliseconds')
    AND (SELECT count(*) FROM social_coin_theses
          WHERE coin_type = $2::text AND state = 'active' AND created_at > now() - interval '1 hour') < $15::int
  RETURNING (extract(epoch FROM created_at) * 1000)::bigint::text AS created_ms`;

export type ThesisInsert = Readonly<{
  thesisId: string;
  coinType: string;
  accountId: string;
  text: string;
  stamp: CoinThesisStamp;
  /** The stamped wallets' digest; null with a private stamp. */
  digest: string | null;
  /** The coin's price and market cap now, kept for a private stamp too. */
  posted: Readonly<{ price_usd: string | null; market_cap_usd: string | null }>;
  perCoinHour: number;
}>;

/** The author as every reader sees them: the list's identity, without an X handle the author hides. */
export async function readThesisAuthor(social: ModuleTransaction<"social">, accountId: string): Promise<IdentityRow> {
  const { rows } = await social.read<IdentityRow>(`SELECT account_id::text, callsign, display_name, avatar_url, x_handle, verified
    FROM social_account_identities WHERE account_id = $1`, [accountId]);
  if (!rows[0]) throw new Error("The thesis author has no public identity.");
  return rows[0];
}

/** The stored row's time in ms, or which limit refused it. */
export async function insertThesis(
  social: ModuleTransaction<"social">,
  input: ThesisInsert,
): Promise<Readonly<{ created_ms: number } | { refused: "thesis_limit"; next_at_ms: number } | { refused: "coin_busy" }>> {
  await social.read(THESIS_LOCKS_SQL, [input.accountId, input.coinType]);
  // A private stamp stores no position at all (migration 0223).
  const stamp = input.stamp.position === "shared" ? input.stamp : null;
  const { rows } = await social.write<{ created_ms: string }>("social_coin_theses", THESIS_INSERT_SQL, [
    input.thesisId, input.coinType, input.accountId, input.text, stamp?.eligibility ?? null, input.digest,
    stamp?.as_of_checkpoint ?? null, stamp?.as_of_ms ?? null, stamp?.balance_atoms ?? null, stamp?.decimals ?? null,
    stamp?.supply_atoms ?? null, stamp?.price_usd ?? null, input.posted.price_usd, input.posted.market_cap_usd, input.perCoinHour,
  ]);
  if (rows[0]) return { created_ms: Number(rows[0].created_ms) };
  const next = await readNextThesisMs(social, input.accountId);
  return next === null ? { refused: "coin_busy" } : { refused: "thesis_limit", next_at_ms: next };
}

type OwnedThesis = Readonly<{ author_account_id: string; state: "active" | "removed" | "deleted" }>;

/** $1 a thesis, its row locked: the author's delete reads it, then writes it. A report's foreign key still passes. */
export const THESIS_FOR_UPDATE_SQL = "SELECT author_account_id::text, state FROM social_coin_theses WHERE thesis_id = $1 FOR NO KEY UPDATE";
export const THESIS_DELETE_SQL =
  "UPDATE social_coin_theses SET state = 'deleted', removed_at = now(), removed_by = 'author' WHERE thesis_id = $1 AND state = 'active'";
export const THESIS_BY_ID_SQL = "SELECT author_account_id::text, state FROM social_coin_theses WHERE thesis_id = $1";
/** One report per account per thesis: a repeat stores nothing. */
export const THESIS_REPORT_SQL = `INSERT INTO social_coin_thesis_reports (thesis_id, reporter_account_id, reason) VALUES ($1, $2, $3)
  ON CONFLICT (thesis_id, reporter_account_id) DO NOTHING`;

/** The author takes their words down; the row and its result stay. Deleting twice is one delete. */
export async function deleteThesis(social: ModuleTransaction<"social">, thesisId: string, accountId: string): Promise<void> {
  const thesis = (await social.read<OwnedThesis>(THESIS_FOR_UPDATE_SQL, [thesisId])).rows[0];
  if (!thesis || thesis.state === "removed") throw new SocialRouteError("not_found");
  if (thesis.author_account_id !== accountId) throw new SocialRouteError("not_author");
  if (thesis.state === "active") await social.write("social_coin_theses", THESIS_DELETE_SQL, [thesisId]);
}

/** Stores one report of an active thesis by someone else; false when this account had already reported it. */
export async function reportThesis(social: ModuleTransaction<"social">, thesisId: string, accountId: string, reason: string | undefined): Promise<boolean> {
  const thesis = (await social.read<OwnedThesis>(THESIS_BY_ID_SQL, [thesisId])).rows[0];
  if (thesis?.state !== "active") throw new SocialRouteError("not_found");
  if (thesis.author_account_id === accountId) throw new SocialRouteError("cannot_report_self");
  return (await social.write("social_coin_thesis_reports", THESIS_REPORT_SQL, [thesisId, accountId, reason || null])).rowCount === 1;
}

/** Whether a thesis can take a like: only one its author and the moderators left up. */
export async function isActiveThesis(social: ModuleTransaction<"social">, thesisId: string): Promise<boolean> {
  return (await social.read<OwnedThesis>(THESIS_BY_ID_SQL, [thesisId])).rows[0]?.state === "active";
}
