import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { HomeHoldersPage } from "@blast/core/modules/social/contracts/coin-market.ts";
import { isFreshPrice } from "@blast/core/modules/social/portfolio/read.ts";
import { addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { BLAST_LAUNCH_COINS } from "@blast/server/modules/social/read-model/blast-launch-coins.ts";
import { optionalSource, withinBudget } from "@blast/server/modules/social/optional-source.ts";
import { ACCOUNTING_COMPLETE_SQL, ACCOUNTING_FLOW_JOIN_SQL } from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { actorOf } from "./aggregate.ts";
import { readPeople, type BoundedRead } from "./coins.ts";
import type { HomeBounds } from "./sql.ts";

type Insights = NonNullable<HomeHoldersPage["insights"]>;
type Coin = Readonly<{ coin_type: string; price_usd: string | null; price_as_of_ms: string | null; sale_decimals: number }>;
const DAY_MS = 86_400_000;
const MAX_ROWS = 20_000;
const MAX_BUYERS = 1_000;
const TRADE_KINDS = ["trade_buy", "trade_sell", "trade_unresolved"];

// One day of this coin, then one existence probe per distinct buying wallet
// against the actor/time index, across indexed Blast launches. No identity joins.
const BUYERS = `SELECT summary.* FROM (WITH buys AS MATERIALIZED (
  SELECT a.actor FROM chain_read_v1.activity a
  WHERE a.coin_type = $1 AND a.kind = 'trade_buy' AND a.timestamp_ms BETWEEN $2 AND $3 AND a.checkpoint <= $4
  LIMIT ${MAX_ROWS + 1}
), wallets AS MATERIALIZED (
  SELECT DISTINCT actor FROM buys WHERE actor IS NOT NULL LIMIT ${MAX_BUYERS + 1}
)
SELECT count(*)::int AS wallets, count(*) FILTER (WHERE NOT EXISTS (
  SELECT 1 FROM chain_read_v1.activity prev
  WHERE prev.actor = w.actor AND prev.timestamp_ms < $2 AND prev.checkpoint <= $4 AND prev.kind = ANY($5::text[])
    AND EXISTS (SELECT 1 FROM ${BLAST_LAUNCH_COINS} launch WHERE launch.coin_type = prev.coin_type)
))::int AS first_time
FROM wallets w HAVING count(*) <= ${MAX_BUYERS} AND (SELECT count(*) FROM buys) <= ${MAX_ROWS}) summary`;
assertChainReadThroughViews(BUYERS);

// Start with the coin ledger, including traders whose balance row is gone.
// A capped ledger is unavailable, never a ranking of an arbitrary prefix.
// What is on chain is public (Jose, 2026-12-18), so every wallet is ranked:
// an account that shares its portfolio as one trader across all its currently
// named wallets, including wallets that only received transfers, and every
// other wallet on its own, unnamed. Never attribute a trade from before
// linking or sharing to an account: with $7, a wallet that traded before the
// rule named it ranks on its own, unnamed, and leaves its account's total.
// $7 false ranks only the sharing accounts, for readers from before unnamed
// traders (`all_traders=1`), as they always were.
const RANKING = `SELECT results.* FROM (WITH indexed_coin_rows AS MATERIALIZED (
  SELECT a.actor,a.timestamp_ms,a.kind,a.checkpoint,a.tx_slot,a.event_slot,a.part,a.usd_value,a.coin_amount
  FROM chain_read_v1.activity a WHERE a.coin_type = $1 AND a.kind = ANY($4::text[])
  LIMIT ${MAX_ROWS + 1}
), scope AS MATERIALIZED (
  SELECT count(*) <= ${MAX_ROWS} AS covered FROM indexed_coin_rows
), named AS MATERIALIZED (
  SELECT n.* FROM (${namedWalletsOfSql("ARRAY(SELECT DISTINCT actor FROM indexed_coin_rows WHERE (SELECT covered FROM scope))")}) n
  JOIN social_accounts s ON s.account_id = n.account_id AND s.portfolio_public
  WHERE n.named_from_ms <= $3
), early AS MATERIALIZED (
  SELECT r.actor FROM indexed_coin_rows r JOIN named n ON n.address = r.actor
  WHERE $7::boolean AND r.timestamp_ms < n.named_from_ms GROUP BY r.actor
), attributed AS MATERIALIZED (
  SELECT n.* FROM named n WHERE n.address NOT IN (SELECT actor FROM early)
), wallets AS MATERIALIZED (
  SELECT n.* FROM (${namedWalletsOfSql(`ARRAY(SELECT w.address FROM (${addressesOfAccountsSql("ARRAY(SELECT DISTINCT account_id FROM attributed)")}) w)`)}) n
  WHERE n.named_from_ms <= $3 AND n.account_id IN (SELECT account_id FROM attributed) AND n.address NOT IN (SELECT actor FROM early)
), account_totals AS MATERIALIZED (
  SELECT w.account_id,coalesce(sum(b.balance),0) AS balance FROM wallets w
  LEFT JOIN chain_read_v1.coin_balances b ON b.coin_type = $1 AND b.owner = w.address
  GROUP BY w.account_id
), keyed AS (
  SELECT r.*,n.account_id,n.named_from_ms,CASE WHEN n.account_id IS NULL THEN r.actor END AS wallet
  FROM indexed_coin_rows r LEFT JOIN attributed n ON n.address = r.actor
  WHERE (SELECT covered FROM scope) AND r.actor IS NOT NULL AND ($7::boolean OR n.account_id IS NOT NULL)
), flows AS (
  SELECT r.account_id,r.wallet,r.kind,r.usd_value,
    (r.timestamp_ms BETWEEN coalesce(r.named_from_ms,r.timestamp_ms) AND $3 AND r.checkpoint <= $2 AND r.coin_amount > 0
      AND r.usd_value IS NOT NULL AND (${ACCOUNTING_COMPLETE_SQL})) IS TRUE AS complete,
    sum(CASE WHEN r.kind = 'trade_buy' THEN r.coin_amount ELSE -r.coin_amount END) OVER (
      PARTITION BY r.account_id,r.wallet ORDER BY r.checkpoint,r.tx_slot,r.event_slot,r.part ROWS UNBOUNDED PRECEDING
    ) AS running,
    CASE WHEN r.kind = 'trade_buy' THEN r.coin_amount ELSE -r.coin_amount END AS delta
  FROM keyed r
  ${ACCOUNTING_FLOW_JOIN_SQL}
), ledger AS (
  SELECT account_id,wallet,sum(delta) AS tracked,sum(usd_value) FILTER (WHERE kind = 'trade_buy') AS bought,
    coalesce(sum(usd_value) FILTER (WHERE kind = 'trade_sell'),0) AS sold
  FROM flows GROUP BY account_id,wallet
  HAVING bool_and(complete) AND min(running) >= 0 AND sum(usd_value) FILTER (WHERE kind = 'trade_buy') >= 1
), valued AS (
  SELECT l.account_id,l.wallet,l.bought,l.sold,b.balance * $5::numeric / power(10::numeric,$6::int) AS holding
  FROM ledger l
  LEFT JOIN account_totals t ON t.account_id = l.account_id
  LEFT JOIN chain_read_v1.coin_balances cb ON l.account_id IS NULL AND cb.coin_type = $1 AND cb.owner = l.wallet
  CROSS JOIN LATERAL (SELECT CASE WHEN l.account_id IS NOT NULL THEN t.balance ELSE coalesce(cb.balance, 0) END AS balance) b
  WHERE b.balance = l.tracked AND (b.balance = 0 OR $5::numeric IS NOT NULL)
), ranked AS (
  SELECT v.*,coalesce(holding,0)+sold-bought AS gain FROM valued v ORDER BY gain DESC,account_id,wallet LIMIT 20
)
SELECT s.covered,t.account_id::text,t.wallet,round(t.bought,2)::text AS bought_usd,round(t.sold,2)::text AS sold_usd,
  round(coalesce(t.holding,0),2)::text AS holding_usd,round(t.gain,2)::text AS pnl_usd
FROM scope s LEFT JOIN ranked t ON true ORDER BY t.gain DESC,t.account_id,t.wallet) results`;
assertChainReadThroughViews(RANKING);

type Trader = NonNullable<Insights["public_traders"]>[number];
type Ranked = Omit<Trader, "actor"> & { covered: boolean; account_id: string | null; wallet: string | null };

async function rank(db: ReadableDatabase, coin: Coin, bounds: HomeBounds, through: number, nowMs: number, everyone: boolean): Promise<Insights["public_traders"]> {
  const price = coin.price_usd !== null && coin.price_as_of_ms !== null
    ? { usd_price: coin.price_usd, as_of_ms: Number(coin.price_as_of_ms) } : undefined;
  const { rows } = await db.read<Ranked>(RANKING, [coin.coin_type, bounds.marketCheckpoint, through, TRADE_KINDS,
    isFreshPrice(price, nowMs) ? price.usd_price : null, coin.sale_decimals, everyone]);
  if (!rows[0]?.covered) return null;
  const people = await readPeople(db, rows.flatMap(row => row.account_id ? [row.account_id] : []));
  return rows.flatMap(({ account_id, wallet, bought_usd, sold_usd, holding_usd, pnl_usd }): Trader[] => {
    const figures = { bought_usd, sold_usd, holding_usd, pnl_usd };
    if (wallet) return [{ actor: { type: "address", address: wallet, short: shortAddress(wallet) }, ...figures }];
    // An account without a callsign has no name to show and no single wallet to show instead.
    if (!account_id || !people.identities.get(account_id)?.callsign) return [];
    const actor = actorOf({ account_id, wallet: "" }, people.identities);
    return actor.type === "account" ? [{ actor, ...figures }] : [];
  });
}

// Do not let an optional, cold leaderboard consume the holders request's
// timeout. The runtime supplies the same transaction budget as Home stats.
function part<T>(db: ReadableDatabase, bounded: BoundedRead | undefined, name: string, read: (source: ReadableDatabase) => Promise<T>) {
  return withinBudget(name, signal => optionalSource(name,
    () => bounded ? bounded(650, read, signal) : read(db), null), 750, null);
}

/** `everyone`: rank unnamed wallets too (`all_traders=1`); without it only accounts that share their portfolio. */
export async function readCoinInsights(db: ReadableDatabase, coin: Coin, bounds: HomeBounds, nowMs: number, bounded?: BoundedRead, everyone = false): Promise<Insights> {
  const through = bounds.marketClockMs ?? bounds.clockMs;
  const since = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const [public_traders, buyers_today] = await Promise.all([
    part(db, bounded, "coin_traders", source => rank(source, coin, bounds, through, nowMs, everyone)),
    through < since ? null : part(db, bounded, "coin_buyers", async source => {
      const { rows } = await source.read<{ wallets: number; first_time: number }>(BUYERS,
        [coin.coin_type, since, through, bounds.marketCheckpoint, TRADE_KINDS]);
      const row = rows[0];
      return row ? { since_ms: since, wallets: row.wallets, new_to_blast: row.first_time } : null;
    }),
  ]);
  return { through_ms: through, public_traders, buyers_today };
}
