import { throughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { COIN_THESES_PAGE_SIZE, THESES_TOP_MAX_MULTIPLE, THESES_TOP_POOL, THESES_TOP_SIZE, type ThesisFeed } from "@blast/core/modules/social/contracts/coin-theses.ts";
import { Params } from "@blast/core/modules/social/presales/sql.ts";
import { displayPriceOf, displayPricesIn } from "@blast/core/modules/social/prices/test-sui.ts";
import { rollingPriceAtSql } from "@blast/server/modules/social/prices/price-at.ts";
import { AUTHOR_JOIN, STAMP_COLUMNS, THESIS_COLUMNS, beforeSql, type StampedThesisRow, type ThesisRow } from "./store.ts";

/** A card's row: the thesis, its coin, the coin's figures at the post and the likes. */
export type ThesisCardRow = ThesisRow & Readonly<{ coin_type: string; posted_usd: string | null; posted_market_cap_usd: string | null; likes: number }>;

export type ThesisFeedQuery = Readonly<{
  order: "new" | "top";
  coin?: string | null;
  /** A callsign. */
  author?: string | null;
  /** An account id: only the accounts it follows. */
  followedBy?: string;
  before?: Readonly<{ ms: string; id: string }> | null;
}>;

const accountOf = (callsign: string) => `(SELECT account_id FROM social_account_callsigns WHERE callsign = ${callsign})`;

/** The coin's price when `thesis` was posted, as `old.usd_price`, for one from before that price was kept with it. */
const oldPriceOf = (thesis: string) => `LEFT JOIN LATERAL (
      SELECT q.usd_price FROM (${rollingPriceAtSql(`${thesis}.coin_type`, `(extract(epoch FROM ${thesis}.created_at) * 1000)::bigint`)}) q WHERE ${thesis}.posted_price_usd IS NULL
    ) old ON TRUE`;

/**
 * One page of active theses by live authors. `picked` takes the newest (`social_coin_theses_new_idx`, or the coin's or
 * the author's index): the page and one more for `new`; for `top` `THESES_TOP_POOL`, of the last 30 days unless it is about one coin. A thesis
 * from before posting prices were kept takes the coin's price at that time from the index.
 *
 * Top's score is the likes, without the author's own, plus how many times the coin's price has multiplied since the
 * post, at most `THESES_TOP_MAX_MULTIPLE`; a price that isn't known counts as 1x. Each author stands there once, with
 * their best.
 */
export function thesisFeedSql(query: ThesisFeedQuery, params: Params): string {
  const top = query.order === "top";
  const where = [
    "t.state = 'active'",
    ...(top && !query.coin ? ["t.created_at > now() - interval '30 days'"] : []),
    ...(query.coin ? [`t.coin_type = ${params.add(query.coin)}`] : []),
    ...(query.author ? [`t.author_account_id = ${accountOf(params.add(query.author))}`] : []),
    ...(query.followedBy ? [`t.author_account_id IN (SELECT f.target_id::uuid FROM social_follows f
      WHERE f.follower_account_id = ${params.add(query.followedBy)}::uuid AND f.target_kind = 'account')`] : []),
    ...(query.before ? [beforeSql(params.add(query.before.ms), params.add(query.before.id))] : []),
  ];
  const multiple = `least(coalesce(now_price.usd_price / nullif(p.posted_usd, 0), 1), ${THESES_TOP_MAX_MULTIPLE})`;
  return throughViews(`SELECT ${THESIS_COLUMNS}, t.coin_type, trim_scale(p.posted_usd)::text AS posted_usd, trim_scale(t.posted_market_cap_usd)::text AS posted_market_cap_usd, p.likes
  FROM (WITH picked AS MATERIALIZED (
    SELECT t.thesis_id, t.author_account_id, t.coin_type, t.created_at, t.posted_price_usd
    FROM social_coin_theses t
    JOIN social_accounts a ON a.account_id = t.author_account_id AND a.deleted_at IS NULL
    WHERE ${where.join(" AND ")}
    ORDER BY t.created_at DESC, t.thesis_id LIMIT ${top ? THESES_TOP_POOL : COIN_THESES_PAGE_SIZE + 1}
  ), posted AS MATERIALIZED (
    SELECT p.*, coalesce(p.posted_price_usd, old.usd_price) AS posted_usd, liked.likes, liked.by_others
    FROM picked p ${oldPriceOf("p")}
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS likes, count(*) FILTER (WHERE r.account_id <> p.author_account_id)::int AS by_others
      FROM social_reactions r WHERE r.entry_id = 't:' || p.thesis_id::text AND r.reaction = 'rocket'
    ) liked
  )
    ${top ? `SELECT * FROM (
      SELECT DISTINCT ON (p.author_account_id) p.*, p.by_others + ${multiple} AS score
      FROM posted p LEFT JOIN ${displayPricesIn("ARRAY(SELECT DISTINCT listed.coin_type FROM posted listed)")} now_price ON now_price.coin_type = p.coin_type
      ORDER BY p.author_account_id, score DESC, p.created_at DESC, p.thesis_id
    ) best ORDER BY score DESC, created_at DESC, thesis_id LIMIT ${THESES_TOP_SIZE}` : "SELECT p.*, 0 AS score FROM posted p"}
  ) p JOIN social_coin_theses t ON t.thesis_id = p.thesis_id
  ${AUTHOR_JOIN}
  ORDER BY p.score DESC, p.created_at DESC, p.thesis_id`);
}

export async function readThesisFeedRows(db: ReadableDatabase, query: ThesisFeedQuery): Promise<readonly ThesisCardRow[]> {
  const params = new Params();
  const text = thesisFeedSql(query, params);
  return (await db.read<ThesisCardRow>(text, params.values)).rows;
}

/** What the holding of a thesis is worked out from. `presale_id`: its coin's sale, when it had one. */
export type HeldThesisRow = StampedThesisRow & Readonly<{ coin_type: string; presale_id: string | null }>;

/** $1 thesis ids: the active ones by live authors. */
const THESES_BY_ID_SQL = throughViews(`SELECT ${THESIS_COLUMNS}, ${STAMP_COLUMNS}, t.coin_type,
    (SELECT p.presale_id FROM chain_read_v1.presales p WHERE p.sale_token = t.coin_type LIMIT 1) AS presale_id
  FROM social_coin_theses t
  ${AUTHOR_JOIN}
  WHERE t.thesis_id = ANY($1::uuid[]) AND t.state = 'active'`);

export const readThesesById = async (db: ReadableDatabase, ids: readonly string[]) => (await db.read<HeldThesisRow>(THESES_BY_ID_SQL, [ids])).rows;

/** The newest theses of one author the record is read from. */
const RECORD_THESES = 1_000;

/** $1 a callsign: its theses over every coin, the ones it deleted included, against the coins' prices now. */
export const THESIS_RECORD_SQL = throughViews(`SELECT count(*)::int AS theses, count(*) FILTER (WHERE mine.multiple > 1)::int AS up,
    trim_scale(round(max(mine.multiple), 4))::text AS best
  FROM (
    SELECT pr.usd_price / nullif(coalesce(t.posted_price_usd, old.usd_price), 0) AS multiple
    FROM social_coin_theses t
    JOIN social_accounts a ON a.account_id = t.author_account_id AND a.deleted_at IS NULL
    LEFT JOIN ${displayPriceOf("t.coin_type")} pr ON TRUE
    ${oldPriceOf("t")}
    WHERE t.author_account_id = ${accountOf("$1")} AND t.state IN ('active', 'deleted')
    ORDER BY t.created_at DESC LIMIT ${RECORD_THESES}
  ) mine`);

export async function readThesisRecord(db: ReadableDatabase, callsign: string): Promise<NonNullable<ThesisFeed["record"]>> {
  return (await db.read<NonNullable<ThesisFeed["record"]>>(THESIS_RECORD_SQL, [callsign])).rows[0]!;
}
