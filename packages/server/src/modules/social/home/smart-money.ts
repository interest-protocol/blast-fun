import { SMART_MONEY_LEADERBOARD_LIMIT, type SmartMoneyPage, type SmartMoneyFill, type SmartMoneyRule, type SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { ACTIVITY_ID_PATTERN } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import { namedWalletsOfSql, shownWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS, TEST_SUI_LAUNCH_TYPES } from "../read-model/blast-launch-coins.ts";
import { accountPnlRankReadFailed, isAccountPnlRankFailure, smartMoneyInfraRule } from "./account-pnl-rank.ts";
import { parseChartTradesQuery } from "./chart-trades.ts";

type Query = {
  mode: "tags" | "chart" | "wallet" | "profile" | "leaderboard";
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
 * Every wallet's chain record is shown (Jose, 2026-12-18: what is on chain is shown; only the link to
 * an account is private). A wallet NAMED does not cover is listed with no callsign and no avatar. An
 * account's profile lists only the wallets NAMED covers.
 */
const ANONYMOUS: Identity = Object.freeze({ actor: "", callsign: null, avatarUrl: null });

// The replica can prefilter for pagination, but the primary makes the final decision.
const NAMED = "a.portfolio_public AND n.named_from_ms <= h.first_ms";
/** On blast-infra's ranking a wallet is named as its own page names it now (`shownWalletsOfSql`), the rule infra groups by. */
const SHOWN = "a.portfolio_public AND n.named_from_ms <= extract(epoch FROM now()) * 1000";

/**
 * What `smart` is computed from. `worker`: the worker's own positions, any wallet with positive realized
 * USD across Blast (`net`). `infra` (`BLAST_SMART_MONEY_INFRA_RANK`): blast-infra's label, which ranks an
 * account's shown wallets together and every other wallet alone (`chain_read_v1.smart_money_wallets`). Only
 * `smart` (and the leaderboard's list, which is its Smart Money) and the naming rule change: trades, scores
 * and the cut stay the worker's. One page never mixes the two.
 */
export type SmartSource = "worker" | "infra";

/** blast-infra's Smart Money, by wallet. `account` is the one a wallet was ranked under, null when it was ranked alone. */
const SMART_WALLETS = `
    smart_wallets AS MATERIALIZED (
      SELECT w.wallet, w.sm_realized_rank AS rank, CASE WHEN w.sm_entity_kind = 'wallet' THEN NULL ELSE coalesce(w.sm_entity, '') END AS account
      FROM chain_read_v1.smart_money_wallets w
      WHERE w.smart_money AND w.sm_realized_rank IS NOT NULL AND w.sm_realized_usd IS NOT NULL
    ),`;
assertChainReadThroughViews(`SELECT * FROM (WITH ${SMART_WALLETS.trim().replace(/,$/, "")} SELECT * FROM smart_wallets) AS s`);

/** Whether `actor` is Smart Money; `net` is its worker figure. */
function smartSql(source: SmartSource, actor: string, net: string): string {
  return source === "worker" ? `coalesce(${net}>0,false)` : `EXISTS (SELECT 1 FROM smart_wallets sw WHERE sw.wallet=${actor})`;
}

/** On blast-infra's ranking, the account `actor` was ranked under, for `publish` to check on the primary. */
function accountSql(source: SmartSource, actor: string): string {
  return source === "worker" ? "" : `'account',(SELECT sw.account FROM smart_wallets sw WHERE sw.wallet=${actor}),`;
}

/**
 * The rule a worker page's `smart` followed, stamped on the page so clients never hard-code it: its
 * leaderboard read lists only the best `SMART_MONEY_LEADERBOARD_LIMIT` by net. A page on blast-infra's
 * ranking carries blast-infra's own stamp (`smartMoneyInfraRule`), the same on every read.
 */
function workerRule(mode: Query["mode"]): SmartMoneyRule {
  return { basis: "net", cutoff: mode === "leaderboard" ? SMART_MONEY_LEADERBOARD_LIMIT : null };
}

/** The leaderboard's list: the worker's best by net, or on blast-infra's ranking its Smart Money wallets by rank. */
function leaderboardOrder(source: SmartSource): string {
  return source !== "worker"
    ? "ORDER BY (SELECT sw.rank FROM smart_wallets sw WHERE sw.wallet=actor), actor"
    : `WHERE net>0 ORDER BY net DESC, actor LIMIT ${SMART_MONEY_LEADERBOARD_LIMIT}`;
}

function walletScores(mode: Query["mode"], source: SmartSource) {
  if (mode === "chart" || mode === "tags") return "ARRAY[]::json[]";
  const order = mode === "leaderboard" ? leaderboardOrder(source) : "ORDER BY actor";
  return `ARRAY(SELECT json_build_object('wallet',actor,'firstMs',first_ms::text,
        'smart',${smartSql(source, "actor", "net")},${accountSql(source, "actor")}
        'realizedUsd',trim_scale(net * 1e-18)::text,'buys',buys,'sells',sells,'wins',wins,'losses',losses)
        FROM scores ${order})`;
}

function actorSql(mode: Query["mode"], source: SmartSource) {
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
  const candidates = mode === "leaderboard" ? "" : candidateSql(query, cards, limit);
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
    ${cards ? "" : candidates}${smart === "worker" ? "" : SMART_WALLETS}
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
      FROM actors r JOIN social_smart_positions s USING (actor)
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
      SELECT h.* FROM totals h LEFT JOIN named n ON n.address=h.actor
      LEFT JOIN social_accounts a ON a.account_id=n.account_id
      WHERE ${profile ? (smart === "worker" ? NAMED : SHOWN) : "TRUE"}
    )
    ${resultSql(mode, candidates, cards, limit, smart)}
  ) AS smart_money`;
}

/** Chart mode returns only Smart Money's fills. */
function tradeFilter(mode: Query["mode"], cards: boolean, source: SmartSource): string {
  if (cards) return "h.complete";
  if (mode !== "chart") return "true";
  return source === "worker" ? "s.net > 0" : smartSql(source, "t.actor", "s.net");
}

function resultSql(mode: Query["mode"], candidates: string, cards: boolean, limit: number, source: SmartSource) {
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
        'quoteAmount',t.quote_amount::text,'usd',t.usd_value::text,'smart',${smartSql(source, "t.actor", "s.net")},${accountSql(source, "t.actor")}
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

/** `account` only on blast-infra's ranking: the one a Smart Money wallet was ranked under, null when it was ranked alone. */
type Candidate<T> = Omit<T, "wallet" | "callsign" | "avatarUrl"> & { wallet: string; firstMs: string; account?: string | null };
type Candidates = {
  wallets: Candidate<SmartMoneyScore>[];
  trades: Candidate<SmartMoneyFill>[];
  next: string | null;
  checkpoint: string;
  asOfMs: string;
};
type Identity = Pick<SmartMoneyScore, "callsign" | "avatarUrl"> & { actor: string; account?: string };

/** $1 the page's actors with their first trade, $2 a profile's callsign. */
const NAMED_SQL = `SELECT * FROM (WITH actors AS MATERIALIZED (
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(actor text, first_ms bigint)
       ), named AS MATERIALIZED (${namedWalletsOfSql("ARRAY(SELECT actor FROM actors)")})
       SELECT h.actor, i.callsign, i.avatar_url AS "avatarUrl"
       FROM actors h LEFT JOIN named n ON n.address=h.actor
       LEFT JOIN social_accounts a ON a.account_id=n.account_id
       LEFT JOIN social_account_identities i ON i.account_id=n.account_id
       WHERE (${NAMED}) AND ($2::text IS NULL OR EXISTS (
         SELECT 1 FROM social_account_callsigns c WHERE c.account_id=n.account_id AND c.callsign=$2))
       ) AS visible`;
/** The same parameters, named as the wallet page does, with the account to compare with blast-infra's. */
const SHOWN_SQL = `SELECT shown.address AS actor, shown.account_id::text AS account, shown.callsign, shown.avatar_url AS "avatarUrl"
  FROM (${shownWalletsOfSql("ARRAY(SELECT r.actor FROM jsonb_to_recordset($1::jsonb) AS r(actor text))")}) shown
  WHERE $2::text IS NULL OR EXISTS (SELECT 1 FROM social_account_callsigns c WHERE c.account_id=shown.account_id AND c.callsign=$2)`;

/** A page's rows, the rule their `smart` follows, and where both came from. */
type RuledCandidates = Readonly<{ page: Candidates; rule: SmartMoneyRule; source: SmartSource }>;

// Only page actors go to the primary. A stale replica cannot release a revoked
// wallet, old callsign or avatar. Profile membership is checked again there too.
async function publish(primary: ReadableDatabase, { page, rule, source }: RuledCandidates, query: Query): Promise<SmartMoneyPage> {
  const actors = new Map([...page.wallets, ...page.trades].map((row) => [row.wallet, row.firstMs]));
  const identities = new Map<string, Identity>();
  if (actors.size) {
    const { rows } = await primary.read<Identity>(source === "worker" ? NAMED_SQL : SHOWN_SQL,
      [JSON.stringify(Array.from(actors, ([actor, first_ms]) => ({ actor, first_ms }))), query.callsign ?? null]);
    for (const row of rows) identities.set(row.actor, row);
  }
  function visible<T extends { wallet: string; firstMs: string; account?: string | null; smart: boolean }>({ wallet, firstMs, account, ...rest }: T) {
    void firstMs; // Only the primary needs this sharing boundary.
    const named = identities.get(wallet);
    // Ranked under an account the primary does not show for this wallet now (infra regroups within its refresh):
    // the row is unnamed and untagged until then, and leaves a list of Smart Money only.
    const regrouping = typeof account === "string" && named?.account !== account;
    if (regrouping && (query.mode === "leaderboard" || query.mode === "chart")) return [];
    const identity = (regrouping ? undefined : named) ?? (query.mode === "profile" ? undefined : ANONYMOUS);
    if (!identity) return [];
    return [{ ...rest, ...(regrouping && { smart: false }), wallet: query.mode === "profile" ? null : wallet, callsign: identity.callsign, avatarUrl: identity.avatarUrl }];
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

/** The page before the primary decides who is shown: the one read that touches blast-infra's ranking. */
async function readCandidates(db: ReadableDatabase, query: Query, source: SmartSource): Promise<Candidates> {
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
  return rows[0];
}

export type SmartMoneyOptions = Readonly<{
  /** `BLAST_SMART_MONEY_INFRA_RANK`: `smart` from blast-infra's ranking while its views are available. */
  infraRank?: boolean;
  nowMs?: number;
}>;

/** Null when blast-infra's ranking cannot be read: the worker's rule then serves the whole page. */
async function readInfraCandidates(db: ReadableDatabase, query: Query, nowMs: number): Promise<RuledCandidates | null> {
  const rule = await smartMoneyInfraRule(db, nowMs);
  if (!rule) return null;
  try {
    return { page: await readCandidates(db, query, "infra"), rule, source: "infra" };
  } catch (error) {
    if (!isAccountPnlRankFailure(error)) throw error;
    accountPnlRankReadFailed("smart_money", error, nowMs);
    return null;
  }
}

/**
 * One Smart Money page. Behind `options.infraRank`, `smart` is blast-infra's label while its view can be
 * read (`smartMoneyInfraRule`); otherwise, or when reading it fails (`isAccountPnlRankFailure`), the
 * worker's rule serves the whole page. Any other failure is the request's. `smartRule` says which rule
 * the page applied.
 */
export async function readSmartMoney(db: ReadableDatabase, primary: ReadableDatabase, query: Query, options: SmartMoneyOptions = {}): Promise<SmartMoneyPage> {
  const infra = options.infraRank === true ? await readInfraCandidates(db, query, options.nowMs ?? Date.now()) : null;
  return publish(primary, infra ?? { page: await readCandidates(db, query, "worker"), rule: workerRule(query.mode), source: "worker" }, query);
}
