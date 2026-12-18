import { SMART_MONEY_LEADERBOARD_LIMIT, SMART_MONEY_MIN_REALIZED_USD, SMART_MONEY_RANK_CUTOFF, type SmartMoneyPage, type SmartMoneyFill, type SmartMoneyRule, type SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { ACTIVITY_ID_PATTERN } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS, TEST_SUI_LAUNCH_TYPES } from "../read-model/blast-launch-coins.ts";
import { parseMarketCoin } from "./market.ts";
import { LEVEL_ACTORS, LEVEL_INPUT, levelOutput } from "./trader-levels.ts";
import { SMART_MONEY_COLUMNS, SmartMoneyStampUnusable, accountPnlRankReadFailed, isAccountPnlRankFailure, smartMoneyInfraRead, smartMoneyLabelFailed } from "./account-pnl-rank.ts";
import { parseChartTradesQuery } from "./chart-trades.ts";

type Query = {
  mode: "levels" | "tags" | "chart" | "wallet" | "profile" | "leaderboard";
  outcome?: "win" | "loss" | "all";
  coin?: string;
  from?: number;
  to?: number;
  positions?: string[];
  wallet?: string;
  callsign?: string;
  before?: [string, string];
};
function invalid(): never {
  throw new SocialRouteError("invalid_parameter", { extra: { parameter: "smart_money" } });
}

function parseBefore(params: URLSearchParams) {
  let before: Query["before"];
  const cursor = params.get("before");
  if (cursor !== null) {
    const [ms, id, ...extra] = cursor.split(",");
    if (extra.length || !ms || !/^\d{1,15}$/.test(ms) || !id || !ACTIVITY_ID_PATTERN.test(id)) invalid();
    before = [ms, id];
  }
  return before;
}

export function parseSmartMoney(params: URLSearchParams): Query {
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) invalid();
  if (keys.length === 1 && params.get("leaderboard") === "1") return { mode: "leaderboard" };
  if (params.has("levels")) {
    if (keys.length !== 2 || params.get("levels") !== "1" || !params.has("coin")) invalid();
    return { mode: "levels", coin: parseMarketCoin(params) };
  }
  const positions = params.get("positions");
  if (positions !== null) {
    const ids = positions.split(",");
    if (keys.length !== 1 || ids.length > 50 || !ids.every((id) => ACTIVITY_ID_PATTERN.test(id))) invalid();
    return { mode: "tags", positions: [...new Set(ids)].sort() };
  }
  const before = parseBefore(params);
  if (params.has("coin")) {
    if (keys.some((key) => !["coin", "from_ms", "to_ms", "before"].includes(key))) invalid();
    const { coinType, fromMs, toMs } = parseChartTradesQuery(params, true);
    return { mode: "chart", coin: coinType, from: fromMs, to: toMs, before };
  }
  return parseCards(params, before);
}

function parseCards(params: URLSearchParams, before: Query["before"]): Query {
  const outcome = params.get("outcome") ?? "win";
  if (outcome !== "win" && outcome !== "loss" && outcome !== "all") invalid();
  if (params.size !== 1 + Number(!!before) + Number(params.has("outcome"))) invalid();
  const wallet = params.get("wallet");
  if (wallet && SUI_OBJECT_ID_PATTERN.test(wallet)) return { mode: "wallet", wallet, before, outcome };
  const callsign = params.get("callsign");
  if (callsign && isSocialCallsign(callsign)) return { mode: "profile", callsign, before, outcome };
  return invalid();
}

// Bound the indexed input, including when no wallet in a busy chart window qualifies.
// Continue from the last examined row, even on a page with no visible markers.
function candidateSql({ mode, outcome }: Query, cards: boolean, limit: number) {
  const sale = outcome === "loss" ? "t.profit < 0" : outcome === "all" ? "t.profit IS NOT NULL" : "t.profit > 0";
  const filter =
    mode === "chart"
      ? "t.coin_type = $1 AND t.timestamp_ms > $2 AND t.timestamp_ms <= $3 AND EXISTS (SELECT 1 FROM assets WHERE coin_type=$1)"
      : mode === "tags"
        ? "t.activity_id = ANY($1::text[])"
        : `${sale} AND EXISTS (SELECT 1 FROM holdings h JOIN scores s USING(actor) WHERE h.actor=t.actor AND h.coin_type=t.coin_type AND h.complete)`;
  const fields =
    mode === "tags"
      ? ""
      : "AND (t.timestamp_ms,t.chain_position) < " +
        (cards ? "($2::bigint,$3::bigint[])" : "($4::bigint,$5::bigint[])");
  return `candidates AS MATERIALIZED (
      SELECT t.* FROM social_smart_trades t WHERE ${filter} ${fields}
      ORDER BY t.timestamp_ms DESC,t.chain_position DESC LIMIT ${limit + 1}
    ),`;
}

/**
 * One wallet's own page shows its chain record whoever holds it (Jose, 2026-12-18: what is on chain
 * is shown; only the link to an account is private). A wallet SHARED does not cover reads as
 * nobody's: no callsign, no avatar. Every other mode still leaves those wallets out.
 */
const ANONYMOUS: Identity = Object.freeze({ actor: "", callsign: null, avatarUrl: null });

/** The wallet's link to its account is public. */
const LINKED = "(a.portfolio_public AND n.named_from_ms <= h.first_ms)";
// The replica can prefilter for pagination, but the primary makes the final decision.
const SHARED = `${LINKED}
  OR (NOT EXISTS (SELECT 1 FROM social_account_wallets w WHERE w.address=h.actor)
    AND NOT EXISTS (SELECT 1 FROM mission_control_account_wallets w WHERE w.sui_address=h.actor)
    AND NOT EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address=h.actor))`;

/**
 * What `smart` is computed from. `worker`: the worker's own positions, any wallet with positive realized
 * USD across Blast (`net`). On blast-infra's ranking (`BLAST_SMART_MONEY_INFRA_RANK`), a wallet the
 * ranking counted for a Smart Money entity (its account, or itself alone): `label` reads blast-infra's own
 * tag (`SMART_MONEY_COLUMNS`, the single source of truth for labels); `rank` applies our copy of its rule
 * (`SMART_MONEY_RANK_CUTOFF`, `SMART_MONEY_MIN_REALIZED_USD`) while those columns are absent. Only
 * `smart` (and the leaderboard's list, which is its Smart Money) changes: trades, scores, the sharing
 * rule and the cut stay the worker's.
 */
export type SmartSource = "worker" | "rank" | "label";

/** Our copy of blast-infra's rule, only while its label columns are absent. */
const SMART_RANK_WALLETS = `
    smart_wallets AS MATERIALIZED (
      SELECT w.wallet, w.entity_kind, r.realized_rank FROM chain_read_v1.account_pnl_rank r
      JOIN chain_read_v1.account_pnl_rank_wallets w ON w.entity = r.entity AND w.entity_kind = r.entity_kind
      WHERE r.realized_rank <= ${SMART_MONEY_RANK_CUTOFF} AND r.realized_usd > ${SMART_MONEY_MIN_REALIZED_USD}
    ),`;
/** blast-infra's tag, by wallet; never from a row without a realized figure and rank (a book infra could not read). */
const SMART_LABEL_WALLETS = `
    smart_wallets AS MATERIALIZED (
      SELECT w.wallet, w.entity_kind, w.realized_rank FROM chain_read_v1.account_pnl_rank_wallets w
      JOIN chain_read_v1.account_pnl_rank r ON r.entity = w.entity AND r.entity_kind = w.entity_kind
      WHERE w.${SMART_MONEY_COLUMNS.tag} AND w.realized_rank IS NOT NULL AND r.realized_usd IS NOT NULL
    ),`;
for (const cte of [SMART_RANK_WALLETS, SMART_LABEL_WALLETS]) {
  assertChainReadThroughViews(`SELECT * FROM (WITH ${cte.trim().replace(/,$/, "")} SELECT * FROM smart_wallets) AS s`);
}

/** The rule blast-infra's tag applied, which every row must carry alike. */
const LABEL_RULE_SQL = `SELECT count(*)::int AS rows, count(r.${SMART_MONEY_COLUMNS.basis})::int AS bases, count(r.${SMART_MONEY_COLUMNS.cutoff})::int AS cutoffs,
    min(r.${SMART_MONEY_COLUMNS.basis}) AS basis, max(r.${SMART_MONEY_COLUMNS.basis}) AS other_basis,
    min(r.${SMART_MONEY_COLUMNS.cutoff})::text AS cutoff, max(r.${SMART_MONEY_COLUMNS.cutoff})::text AS other_cutoff
  FROM chain_read_v1.account_pnl_rank r`;
assertChainReadThroughViews(LABEL_RULE_SQL);

type LabelRuleRow = Readonly<{ rows: number; bases: number; cutoffs: number; basis: string | null; other_basis: string | null; cutoff: string | null; other_cutoff: string | null }>;

/** blast-infra's stamp. Only the realized basis is Smart Money here; rows that disagree say no single rule. */
async function readLabelRule(db: ReadableDatabase): Promise<SmartMoneyRule> {
  const row = (await db.read<LabelRuleRow>(LABEL_RULE_SQL)).rows[0]!;
  const realized = row.rows > 0 && row.bases === row.rows && row.basis === "realized" && row.other_basis === "realized";
  if (!realized) throw new SmartMoneyStampUnusable();
  if (row.cutoffs === 0) return { basis: "realized", cutoff: null };
  if (row.cutoffs !== row.rows || row.cutoff !== row.other_cutoff || !/^\d{1,15}$/.test(row.cutoff!)) throw new SmartMoneyStampUnusable();
  return { basis: "realized", cutoff: Number(row.cutoff) };
}

/**
 * The Smart Money rows that may tag `actor`. A wallet ranked on its own (`entity_kind = 'wallet'`) carries
 * its own tag. An account's row tags a wallet only while `linked`, that wallet's link to its account, is
 * public: the tag would otherwise tell anyone the address belongs to a top account. That holds too for a
 * wallet no link table has any more, which infra may still count for the account it left.
 */
function smartRows(actor: string, linked: string): string {
  return `FROM smart_wallets sw WHERE sw.wallet=${actor} AND (sw.entity_kind='wallet' OR ${linked})`;
}

/** Whether a `scores` row is Smart Money; `row` is that table's alias prefix. */
function smartSql(source: SmartSource, actor: string, row: "" | "s."): string {
  return source === "worker" ? `coalesce(${row}net>0,false)` : `EXISTS (SELECT 1 ${smartRows(actor, `${row}linked`)})`;
}

/** On blast-infra's ranking, whether the tag is the wallet's own, for `publish` to check the others on the primary. */
function ownTagSql(source: SmartSource, actor: string): string {
  return source === "worker" ? "" : `'ownTag',EXISTS (SELECT 1 FROM smart_wallets sw WHERE sw.wallet=${actor} AND sw.entity_kind='wallet'),`;
}

/**
 * The rule a page's `smart` followed, stamped on the page so clients never hard-code it. The worker's
 * leaderboard read lists only its best `SMART_MONEY_LEADERBOARD_LIMIT` by net; on blast-infra's ranking
 * every read, the leaderboard's list included, is exactly the realized-rank rule (blast-infra's own stamp
 * when its label is read, `readLabelRule`).
 */
function smartRule(source: Exclude<SmartSource, "label">, mode: Query["mode"]): SmartMoneyRule {
  if (source === "rank") return { basis: "realized", cutoff: SMART_MONEY_RANK_CUTOFF };
  return { basis: "net", cutoff: mode === "leaderboard" ? SMART_MONEY_LEADERBOARD_LIMIT : null };
}

/** The leaderboard's list: the worker's best by net, or on blast-infra's ranking its Smart Money wallets by rank. */
function leaderboardOrder(source: SmartSource): string {
  return source !== "worker"
    ? `WHERE ${smartSql(source, "actor", "")} ORDER BY (SELECT min(sw.realized_rank) ${smartRows("actor", "linked")}), actor`
    : `WHERE net>0 ORDER BY net DESC, actor LIMIT ${SMART_MONEY_LEADERBOARD_LIMIT}`;
}

function walletScores(mode: Query["mode"], source: SmartSource) {
  if (mode === "chart" || mode === "tags") return "ARRAY[]::json[]";
  const order = mode === "leaderboard" ? leaderboardOrder(source) : "ORDER BY actor";
  return `ARRAY(SELECT json_build_object('wallet',actor,'firstMs',first_ms::text,
        'smart',${smartSql(source, "actor", "")},${ownTagSql(source, "actor")}
        'realizedUsd',trim_scale(net * 1e-18)::text,'buys',buys,'sells',sells,'wins',wins,'losses',losses)
        FROM scores ${order})`;
}

function actorSql(mode: Query["mode"], source: SmartSource) {
  if (mode === "levels") return LEVEL_ACTORS;
  if (mode === "leaderboard") return source !== "worker" ? "SELECT wallet AS actor FROM smart_wallets" : "SELECT DISTINCT actor FROM social_smart_positions WHERE sells > 0";
  if (mode === "profile" || mode === "wallet") return "SELECT actor FROM requested";
  return "SELECT DISTINCT actor FROM candidates";
}

/** The statement for one query; exported so tests can prove the worker's text is unchanged. */
export function smartMoneyStatement(query: Query, smart: SmartSource = "worker") {
  const { mode } = query;
  const profile = mode === "profile";
  const cards = profile || mode === "wallet";
  const limit = cards ? 30 : 300;
  const source = profile
    ? "SELECT w.address AS actor FROM social_wallet_owners w JOIN social_account_callsigns c USING (account_id) WHERE c.callsign = $1"
    : "SELECT $1::text AS actor";
  const candidates = mode === "levels" ? LEVEL_INPUT : mode === "leaderboard" ? "" : candidateSql(query, cards, limit);
  return `SELECT * FROM (WITH
    cut AS MATERIALIZED (
      SELECT (value->>'asOfMs')::bigint AS ms, value->'after'->>0 AS checkpoint
      FROM social_smart_progress CROSS JOIN chain_read_v1.blast_pnl_period p CROSS JOIN chain_read_v1.watermark w
      WHERE value->>'ready' = 'true' AND value->>'first' = p.first_checkpoint::text
        AND value->>'deployment' = w.deployment_fingerprint
        AND w.market_checkpoint IS NOT NULL AND w.presale_checkpoint IS NOT NULL
        AND (value->'after'->>0)::bigint <= least(w.market_checkpoint,w.presale_checkpoint)
        AND (value->>'asOfMs')::bigint >= w.observed_ms - 120000
    ),
    ${cards ? "requested AS MATERIALIZED (" + source + ")," : ""}
    assets AS MATERIALIZED (
      SELECT c.coin_type,c.symbol,c.decimals,c.icon_url
      FROM ${BLAST_LAUNCH_COINS} c
      WHERE NOT EXISTS (SELECT 1 FROM ${TEST_SUI_LAUNCH_TYPES} test WHERE test.coin_type=c.coin_type)
        AND ((c.presale_id IS NOT NULL AND EXISTS (SELECT 1 FROM chain_read_v1.presales s
          WHERE s.presale_id=c.presale_id AND s.lifecycle='migrated'))
          OR (c.launch_id IS NOT NULL AND EXISTS (SELECT 1 FROM chain_read_v1.pools p
            WHERE p.pool_id=c.launch_id AND p.venue='blast_curve' AND p.lifecycle IN ('live','migration_ready','migrated'))
            AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales s WHERE s.sale_token=c.coin_type)))
    ),
    ${cards ? "" : candidates}${smart === "worker" ? "" : smart === "label" ? SMART_LABEL_WALLETS : SMART_RANK_WALLETS}
    actors AS MATERIALIZED (${actorSql(mode, smart)}),
    pending AS MATERIALIZED (
      SELECT DISTINCT a.actor FROM chain_read_v1.activity a
      WHERE a.checkpoint > (SELECT checkpoint::bigint FROM cut)
    ),
    named AS MATERIALIZED (${namedWalletsOfSql("ARRAY(SELECT actor FROM actors)")}),
    holdings AS MATERIALIZED (
      SELECT s.*, a.symbol,a.decimals,a.icon_url,
        s.reconciled AND s.tracked = s.expected AND s.tracked = coalesce(b.balance,0)
          AND NOT EXISTS (SELECT 1 FROM chain_read_v1.coin_unavailable u
            WHERE u.coin_type=s.coin_type AND u.scope='balances') AS complete
      FROM actors r JOIN ${mode === "levels" ? "scoped_positions" : "social_smart_positions"} s USING (actor)
      JOIN assets a USING (coin_type)
      LEFT JOIN LATERAL (SELECT balance FROM chain_read_v1.coin_balances b
        WHERE b.owner=s.actor AND b.coin_type=s.coin_type LIMIT 1) b ON true
      WHERE NOT EXISTS (SELECT FROM pending WHERE pending.actor=s.actor)
    ),
    totals AS (
      SELECT h.actor, min(h.first_ms) AS first_ms, sum(h.buys) AS buys, sum(h.sells) AS sells, coalesce(sum(h.wins) FILTER (WHERE h.complete),0) AS wins,
        coalesce(sum(h.losses) FILTER (WHERE h.complete),0) AS losses,
        CASE WHEN bool_and(h.complete AND h.realised IS NOT NULL) THEN sum(h.realised) END AS net
      FROM holdings h GROUP BY h.actor
    ),
    scores AS MATERIALIZED (
      SELECT h.*${smart === "worker" ? "" : `, ${LINKED} IS TRUE AS linked`} FROM totals h LEFT JOIN named n ON n.address=h.actor
      LEFT JOIN social_accounts a ON a.account_id=n.account_id
      WHERE ${mode === "wallet" ? "TRUE" : SHARED}
    )
    ${resultSql(mode, candidates, cards, limit, smart)}
  ) AS smart_money`;
}

/** Chart mode returns only Smart Money's fills. */
function tradeFilter(mode: Query["mode"], cards: boolean, source: SmartSource): string {
  if (cards) return "h.complete";
  if (mode !== "chart") return "true";
  return source === "worker" ? "s.net > 0" : smartSql(source, "t.actor", "s.");
}

function resultSql(mode: Query["mode"], candidates: string, cards: boolean, limit: number, source: SmartSource) {
  if (mode === "levels") return levelOutput(smartSql(source, "s.actor", "s."));
  return mode === "leaderboard"
    ? `SELECT cut.ms AS "asOfMs", cut.checkpoint, ${walletScores(mode, source)} AS wallets,
       ARRAY[]::json[] AS trades, NULL::text AS next FROM cut`
    : `, ${cards ? candidates : ""}
    page AS (SELECT * FROM candidates ORDER BY timestamp_ms DESC,chain_position DESC LIMIT ${limit})
    SELECT cut.ms AS "asOfMs", cut.checkpoint, ${walletScores(mode, source)} AS wallets,
      ARRAY(SELECT json_build_object(
        'position',t.activity_id,'wallet',t.actor,'firstMs',s.first_ms::text,'timestampMs',t.timestamp_ms,
        'digest',t.digest,'side',t.side,'venue',t.venue,'coin',t.coin_type,'symbol',h.symbol,
        'decimals',h.decimals,'icon',h.icon_url,'amount',t.coin_amount::text,'quote',t.quote_type,
        'quoteAmount',t.quote_amount::text,'usd',t.usd_value::text,'smart',${smartSql(source, "t.actor", "s.")},${ownTagSql(source, "t.actor")}
        'costUsd',CASE WHEN h.complete THEN trim_scale(t.cost * 1e-18)::text END,
        'profitUsd',CASE WHEN h.complete THEN trim_scale(t.profit * 1e-18)::text END,
        'returnPct',CASE WHEN h.complete THEN round(100*t.profit/nullif(t.cost,0),4)::text END)
        FROM page t JOIN holdings h USING(actor,coin_type) JOIN scores s USING(actor)
        WHERE ${tradeFilter(mode, cards, source)}
        ORDER BY t.timestamp_ms DESC,t.chain_position DESC) AS trades,
      CASE WHEN (SELECT count(*) FROM candidates) > ${limit} THEN
        (SELECT timestamp_ms::text || ',' || activity_id FROM page ORDER BY timestamp_ms,chain_position LIMIT 1) END AS next
    FROM cut`;
}

/** `ownTag` only on blast-infra's ranking: whether `smart` is the wallet's own rather than its account's. */
type Candidate<T> = Omit<T, "wallet" | "callsign" | "avatarUrl"> & { wallet: string; firstMs: string; ownTag?: boolean };
type Candidates = {
  wallets: Candidate<SmartMoneyScore>[];
  trades: Candidate<SmartMoneyFill>[];
  next: string | null;
  checkpoint: string;
  asOfMs: string;
};
type Identity = Pick<SmartMoneyScore, "callsign" | "avatarUrl"> & { actor: string };

// Only page actors go to the primary. A stale replica cannot release a revoked
// wallet, old callsign or avatar. Profile membership is checked again there too.
async function publish(primary: ReadableDatabase, page: Candidates, query: Query, rule: SmartMoneyRule): Promise<SmartMoneyPage> {
  const actors = new Map([...page.wallets, ...page.trades].map((row) => [row.wallet, row.firstMs]));
  const identities = new Map<string, Identity>();
  if (actors.size) {
    const { rows } = await primary.read<Identity>(
      `SELECT * FROM (WITH actors AS MATERIALIZED (
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(actor text, first_ms bigint)
       ), named AS MATERIALIZED (${namedWalletsOfSql("ARRAY(SELECT actor FROM actors)")})
       SELECT h.actor, i.callsign, i.avatar_url AS "avatarUrl"
       FROM actors h LEFT JOIN named n ON n.address=h.actor
       LEFT JOIN social_accounts a ON a.account_id=n.account_id
       LEFT JOIN social_account_identities i ON i.account_id=n.account_id
       WHERE (${SHARED}) AND ($2::text IS NULL OR EXISTS (
         SELECT 1 FROM social_account_callsigns c WHERE c.account_id=n.account_id AND c.callsign=$2))
       ) AS visible`,
      [JSON.stringify(Array.from(actors, ([actor, first_ms]) => ({ actor, first_ms }))), query.callsign ?? null],
    );
    for (const row of rows) identities.set(row.actor, row);
  }
  function visible<T extends { wallet: string; firstMs: string; ownTag?: boolean; smart: boolean }>({ wallet, firstMs, ownTag, ...rest }: T) {
    void firstMs; // Only the primary needs this sharing boundary.
    const identity = identities.get(wallet) ?? (query.mode === "wallet" ? ANONYMOUS : undefined);
    if (!identity) return [];
    // The replica tagged this wallet for its account, but the primary no longer names one: the tag goes,
    // and with it the row where only Smart Money is listed.
    const revoked = rest.smart && ownTag === false && identity.callsign === null;
    if (revoked && (query.mode === "leaderboard" || query.mode === "chart")) return [];
    return [{ ...rest, ...(revoked && { smart: false }), wallet: query.mode === "profile" ? null : wallet, callsign: identity.callsign, avatarUrl: identity.avatarUrl }];
  }
  const wallets = page.wallets.flatMap(visible);
  return {
    asOfMs: Number(page.asOfMs),
    checkpoint: page.checkpoint,
    wallets,
    trades: page.trades.flatMap(visible),
    // A profile cursor can identify a sale by a wallet just unlinked on the primary.
    next: query.mode === "chart" || wallets.length === page.wallets.length ? page.next : null,
    smartRule: rule,
  };
}

async function readWith(db: ReadableDatabase, primary: ReadableDatabase, query: Query, source: SmartSource, rule: SmartMoneyRule): Promise<SmartMoneyPage> {
  if (query.mode === "levels") {
    // One primary snapshot so a revoked portfolio cannot affect even an anonymous average.
    const { rows } = await primary.read<{ asOfMs: string; checkpoint: string; levels: NonNullable<SmartMoneyPage["levels"]> }>(
      smartMoneyStatement(query, source), [query.coin],
    );
    const row = rows[0];
    if (!row) throw new SocialRouteError("service_unavailable");
    return { asOfMs: Number(row.asOfMs), checkpoint: row.checkpoint, levels: row.levels, wallets: [], trades: [], next: null, smartRule: rule };
  }
  const args =
    query.mode === "leaderboard"
      ? []
      : query.mode === "tags"
        ? [query.positions]
        : [
            query.wallet ?? query.callsign ?? query.coin,
            ...(query.mode === "chart" ? [query.from, query.to] : []),
            query.before?.[0] ?? "9223372036854775807",
            query.before?.[1].split(":") ?? [],
          ];
  const { rows } = await db.read<Candidates>(smartMoneyStatement(query, source), args);
  if (!rows[0]) throw new SocialRouteError("service_unavailable");
  if (query.positions?.some((id) => BigInt(id.split(":")[0]) > BigInt(rows[0].checkpoint))) {
    throw new SocialRouteError("service_unavailable");
  }
  return publish(primary, rows[0], query, rule);
}

export type SmartMoneyOptions = Readonly<{
  /** `BLAST_SMART_MONEY_INFRA_RANK`: `smart` from blast-infra's ranking while its views are available. */
  infraRank?: boolean;
  nowMs?: number;
}>;

/** blast-infra's label while it can be read, else our copy of its rule over the ranks. */
async function readInfra(db: ReadableDatabase, primary: ReadableDatabase, query: Query, source: "label" | "rank", nowMs: number): Promise<SmartMoneyPage> {
  if (source === "label") {
    try {
      return await readWith(db, primary, query, "label", await readLabelRule(primary));
    } catch (error) {
      if (!isAccountPnlRankFailure(error)) throw error;
      smartMoneyLabelFailed(error, nowMs);
    }
  }
  return readWith(db, primary, query, "rank", smartRule("rank", query.mode));
}

/**
 * One Smart Money page. Behind `options.infraRank`, `smart` follows blast-infra's ranking while both roles
 * can read it (`smartMoneyInfraRead`): its label, then our copy of its rule, then the worker's rule, each
 * taken when the one before fails (`isAccountPnlRankFailure`). If the worker's read fails too, its error is
 * the request's. `smartRule` says which rule the page applied.
 */
export async function readSmartMoney(db: ReadableDatabase, primary: ReadableDatabase, query: Query, options: SmartMoneyOptions = {}): Promise<SmartMoneyPage> {
  const nowMs = options.nowMs ?? Date.now();
  const source = options.infraRank === true ? await smartMoneyInfraRead(primary, db, nowMs) : null;
  if (source) {
    try {
      return await readInfra(db, primary, query, source, nowMs);
    } catch (error) {
      if (!isAccountPnlRankFailure(error)) throw error;
      accountPnlRankReadFailed("smart_money", error, nowMs);
    }
  }
  return readWith(db, primary, query, "worker", smartRule("worker", query.mode));
}
