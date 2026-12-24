import type { SmartMoneyPage, SmartMoneyFill, SmartMoneyScore } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { coinTypeSchema } from "@blast/core/modules/presale/contracts/primitives.ts";
import { ACTIVITY_ID_PATTERN } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import { addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import { namedWalletsOfSql, sharedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { BLAST_LAUNCH_COINS, TEST_SUI_LAUNCH_TYPES } from "../read-model/blast-launch-coins.ts";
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
/** Every wallet's own list, which names them: the account's first page of all outcomes, unless it asks for one coin. */
const listsWallets = ({ mode, outcome, before, coin }: Query) => mode === "profile" && outcome === "all" && !before && !coin;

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

/** `?sale=<position>` alone asks for the trades behind one sale (`sale-replay.ts`); null is every other mode. */
export function parseSale(params: URLSearchParams): string | null {
  const sale = params.get("sale");
  if (sale !== null && (params.size !== 1 || !ACTIVITY_ID_PATTERN.test(sale))) invalid();
  return sale;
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
  if (params.has("coin") && !params.has("callsign")) {
    if (keys.some((key) => !["coin", "from_ms", "to_ms", "before"].includes(key))) invalid();
    const { coinType, fromMs, toMs } = parseChartTradesQuery(params, true);
    return { mode: "chart", coin: coinType, from: fromMs, to: toMs, before };
  }
  return parseCards(params, before);
}

function parseCards(params: URLSearchParams, before: Query["before"]): Query {
  const outcome = params.get("outcome") ?? "win";
  if (outcome !== "win" && outcome !== "loss" && outcome !== "all") invalid();
  const coin = params.get("coin") ?? undefined;
  if (coin !== undefined && !coinTypeSchema.safeParse(coin).success) invalid();
  if (params.size !== 1 + Number(!!before) + Number(params.has("outcome")) + Number(coin !== undefined)) invalid();
  const wallet = params.get("wallet");
  if (wallet && !coin && SUI_OBJECT_ID_PATTERN.test(wallet)) return { mode: "wallet", wallet, before, outcome };
  const callsign = params.get("callsign");
  if (callsign && isSocialCallsign(callsign)) return { mode: "profile", callsign, before, outcome, coin };
  return invalid();
}

// Bound the indexed input, including when no wallet in a busy chart window qualifies.
// Continue from the last examined row, even on a page with no visible markers.
function candidateSql({ mode, outcome, coin }: Query, cards: boolean, limit: number) {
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
  const latest = `ORDER BY t.timestamp_ms DESC,t.chain_position DESC LIMIT ${limit + 1}`;
  // Each wallet's own sales of the coin. One read for all wallets would walk every trade of a busy coin to find a quiet trader's two.
  const source = cards && coin
    ? `(SELECT DISTINCT h.actor FROM holdings h JOIN scores s USING(actor) WHERE h.coin_type=$4 AND h.complete) own
      CROSS JOIN LATERAL (SELECT * FROM social_smart_trades t
        WHERE t.actor=own.actor AND t.coin_type=$4 AND ${sale} ${fields} ${latest}) t`
    : `social_smart_trades t WHERE ${filter} ${fields}`;
  return `candidates AS MATERIALIZED (
      SELECT t.* FROM ${source}
      ${latest}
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

function walletScores(mode: Query["mode"]) {
  if (mode === "chart" || mode === "tags") return "ARRAY[]::json[]";
  const order = mode === "leaderboard" ? "WHERE net>0 ORDER BY net DESC, actor LIMIT 50" : "ORDER BY actor";
  return `ARRAY(SELECT json_build_object('wallet',actor,'firstMs',first_ms::text,
        'smart',coalesce(net>0,false),
        'realizedUsd',trim_scale(net * 1e-18)::text,'buys',buys,'sells',sells,'wins',wins,'losses',losses)
        FROM scores ${order})`;
}

/**
 * The wallets linked to the account behind a callsign, found by the account's own links. Asking the owners
 * view for an account instead ranks every linked wallet there is.
 */
function addressesOfCallsignSql(callsign: string) {
  return addressesOfAccountsSql(`ARRAY(SELECT account_id FROM social_account_callsigns WHERE callsign=${callsign})`);
}

function actorSql(mode: Query["mode"]) {
  if (mode === "leaderboard") return "SELECT DISTINCT actor FROM social_smart_positions WHERE sells > 0";
  if (mode === "profile" || mode === "wallet") return "SELECT actor FROM requested";
  return "SELECT DISTINCT actor FROM candidates";
}

function statement(query: Query) {
  const { mode } = query;
  const profile = mode === "profile";
  const cards = profile || mode === "wallet";
  const limit = cards ? 30 : 300;
  const source = profile
    ? `SELECT address AS actor FROM (${addressesOfCallsignSql("$1")}) linked`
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
    ${cards ? "" : candidates}
    actors AS MATERIALIZED (${actorSql(mode)}),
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
      WHERE ${profile ? NAMED : "TRUE"}
    )
    ${resultSql(mode, candidates, cards, limit)}
  ) AS smart_money`;
}

function resultSql(mode: Query["mode"], candidates: string, cards: boolean, limit: number) {
  return mode === "leaderboard"
    ? `SELECT cut.ms AS "asOfMs", cut.checkpoint, ${walletScores(mode)} AS wallets,
       ARRAY[]::json[] AS trades, NULL::text AS next FROM cut`
    : `, ${cards ? candidates : ""}
    page AS (SELECT * FROM candidates ORDER BY timestamp_ms DESC,chain_position DESC LIMIT ${limit})
    SELECT cut.ms AS "asOfMs", cut.checkpoint, ${walletScores(mode)} AS wallets,
      ARRAY(SELECT json_build_object(
        'position',t.activity_id,'wallet',t.actor,'firstMs',s.first_ms::text,'timestampMs',t.timestamp_ms,
        'digest',t.digest,'side',t.side,'venue',t.venue,'coin',t.coin_type,'symbol',h.symbol,
        'decimals',h.decimals,'icon',h.icon_url,'amount',t.coin_amount::text,'quote',t.quote_type,
        'quoteAmount',t.quote_amount::text,'usd',t.usd_value::text,'smart',coalesce(s.net>0,false),
        'costUsd',CASE WHEN h.complete THEN trim_scale(t.cost * 1e-18)::text END,
        'profitUsd',CASE WHEN h.complete THEN trim_scale(t.profit * 1e-18)::text END,
        'returnPct',CASE WHEN h.complete THEN round(100*t.profit/nullif(t.cost,0),4)::text END)
        FROM page t JOIN holdings h USING(actor,coin_type) JOIN scores s USING(actor)
        WHERE ${cards ? "h.complete" : mode === "chart" ? "s.net > 0" : "true"}
        ORDER BY t.timestamp_ms DESC,t.chain_position DESC) AS trades,
      CASE WHEN (SELECT count(*) FROM candidates) > ${limit} THEN
        (SELECT timestamp_ms::text || ',' || activity_id FROM page ORDER BY timestamp_ms,chain_position LIMIT 1) END AS next
    FROM cut`;
}

type Candidate<T> = Omit<T, "wallet" | "callsign" | "avatarUrl"> & { wallet: string; firstMs: string };
type Candidates = {
  wallets: Candidate<SmartMoneyScore>[];
  trades: Candidate<SmartMoneyFill>[];
  next: string | null;
  checkpoint: string;
  asOfMs: string;
};
type Identity = Pick<SmartMoneyScore, "callsign" | "avatarUrl"> & { actor: string };

/** $2 any callsign of an account: every wallet it shows publicly now, traded or not. */
const LISTED_WALLETS_SQL = `SELECT s.address, s.callsign, NULL, true
  FROM (${sharedWalletsOfSql(`ARRAY(SELECT address FROM (${addressesOfCallsignSql("$2")}) linked)`)}) s
  WHERE s.callsign=(SELECT i.callsign FROM social_account_callsigns c JOIN social_account_identities i ON i.account_id=c.account_id WHERE c.callsign=$2)`;

// Only page actors go to the primary. A stale replica cannot release a revoked
// wallet, old callsign or avatar. Profile membership is checked again there too.
async function publish(primary: ReadableDatabase, page: Candidates, query: Query): Promise<SmartMoneyPage> {
  const actors = new Map([...page.wallets, ...page.trades].map((row) => [row.wallet, row.firstMs]));
  const identities = new Map<string, Identity>();
  const profile = listsWallets(query);
  const accountWallets: string[] = [];
  if (actors.size || profile) {
    // One statement, so an unlink never leaves a wallet in one list and out of the other.
    const { rows } = await primary.read<Identity & { listed: boolean }>(
      `SELECT * FROM (WITH actors AS MATERIALIZED (
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(actor text, first_ms bigint)
       ), named AS MATERIALIZED (${namedWalletsOfSql("ARRAY(SELECT actor FROM actors)")})
       SELECT h.actor, i.callsign, i.avatar_url AS "avatarUrl", false AS listed
       FROM actors h LEFT JOIN named n ON n.address=h.actor
       LEFT JOIN social_accounts a ON a.account_id=n.account_id
       LEFT JOIN social_account_identities i ON i.account_id=n.account_id
       WHERE (${NAMED}) AND i.callsign IS NOT NULL AND ($2::text IS NULL OR EXISTS (
         SELECT 1 FROM social_account_callsigns c WHERE c.account_id=n.account_id AND c.callsign=$2))
       ) AS visible${profile ? ` UNION ALL ${LISTED_WALLETS_SQL}` : ""}`,
      [JSON.stringify(Array.from(actors, ([actor, first_ms]) => ({ actor, first_ms }))), query.callsign ?? null],
    );
    for (const { listed, ...row } of rows) {
      if (listed) accountWallets.push(row.actor);
      else identities.set(row.actor, row);
    }
  }
  function visible<T extends { wallet: string; firstMs: string }>({ wallet, firstMs, ...rest }: T) {
    void firstMs; // Only the primary needs this sharing boundary.
    const identity = identities.get(wallet) ?? (query.mode === "profile" ? undefined : ANONYMOUS);
    if (!identity) return [];
    return [{ ...rest, wallet: query.mode === "profile" ? null : wallet, callsign: identity.callsign, avatarUrl: identity.avatarUrl }];
  }
  const wallets = page.wallets.flatMap(visible);
  // Only release current, primary-confirmed names. Never attach an address to
  // an individual account sale or to a leaderboard entry.
  const publicWallets = profile ? page.wallets
    .filter(row => identities.has(row.wallet))
    .map(row => row.wallet) : undefined;
  return {
    asOfMs: Number(page.asOfMs),
    checkpoint: page.checkpoint,
    wallets,
    ...(publicWallets ? { publicWallets } : {}),
    ...(profile ? { accountWallets: accountWallets.sort() } : {}),
    trades: page.trades.flatMap(visible),
    // A profile cursor can identify a sale by a wallet just unlinked on the primary.
    next: query.mode === "chart" || wallets.length === page.wallets.length ? page.next : null,
  };
}

export async function readSmartMoney(db: ReadableDatabase, primary: ReadableDatabase, query: Query): Promise<SmartMoneyPage> {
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
            ...(query.mode === "profile" && query.coin ? [query.coin] : []),
          ];
  return publish(primary, await readCandidates(db, query, args), query);
}

async function readCandidates(db: ReadableDatabase, query: Query, args: readonly unknown[]): Promise<Candidates> {
  const { rows } = await db.read<Candidates>(statement(query), args);
  if (!rows[0]) throw new SocialRouteError("service_unavailable");
  if (query.positions?.some((id) => BigInt(id.split(":")[0]) > BigInt(rows[0].checkpoint))) {
    throw new SocialRouteError("service_unavailable");
  }
  return rows[0];
}

/** The wallet and coin of a sale the cards show: the same shown coins and complete positions as their lists. */
export async function readShownSale(db: ReadableDatabase, sale: string): Promise<Readonly<{ wallet: string; coin: string; decimals: number }>> {
  const { trades: [trade] } = await readCandidates(db, { mode: "tags", positions: [sale] }, [[sale]]);
  if (!trade || trade.side !== "sell" || trade.profitUsd === null) throw new SocialRouteError("not_found");
  return { wallet: trade.wallet, coin: trade.coin, decimals: trade.decimals };
}
