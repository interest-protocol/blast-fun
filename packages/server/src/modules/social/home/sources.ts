import { liveCoinSql, liveOriginSql } from "@blast/core/modules/social/read-model/test-markets.ts";
import { ecosystemListCoins, fromCatalog, trackedPoolCoins, usdcPoolQuote } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { exactPools, isExactPoolCoin, poolDetails, type MarketPool } from "@blast/server/config/exact-pool.ts";
import { PUBLIC_PRESALES, SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { APP_HOME_BONDING_MIN_BPS, APP_HOME_COLUMN_ROWS, APP_HOME_NEWEST_SEATS } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_NEW_LIMIT, HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { chainPriceOf } from "@blast/core/modules/social/prices/keyed.ts";
import { HOME_DUST_USD } from "@blast/server/modules/social/home/rank.ts";

/**
 * Text of the coin list inside a statement. The checks on a statement read its text and take a `;` or a word like `FROM`
 * in a coin's name for SQL, so anything but a plain word is written as the codes of its characters.
 */
function listText(text: string): string {
  if (/^[\w:./-]*$/.test(text)) return `'${text}'`;
  return `U&'${Array.from(text, (character) => `\\+${character.codePointAt(0)!.toString(16).padStart(6, "0")}`).join("")}'`;
}

type NamedPool = Extract<MarketPool, { symbol: string }>;

function trackedPoolValue(coin: NamedPool) {
  const separator = coin.poolKey.indexOf(":");
  const venue = coin.poolKey.slice(0, separator);
  const poolId = coin.poolKey.slice(separator + 1);
  const fields = [coin.coinType, coin.symbol, coin.name, coin.logoUrl, venue, poolId, coin.quote.coinType, coin.quote.symbol];
  return `(${fields.map(listText).join(",")},${coin.decimals},${coin.quote.decimals})`;
}

function trackedPoolSource(coins: readonly NamedPool[]) {
  if (!coins.length) return "";
  return `UNION ALL
    SELECT t.sale_token,t.sale_symbol,t.sale_name,t.sale_icon_url,t.sale_decimals,t.venue,t.pool_id,
      t.quote_type,t.quote_symbol,t.quote_decimals,TRUE,NULL,NULL,NULL,NULL
    FROM (VALUES ${coins.map(trackedPoolValue).join(",\n")}) t(sale_token,sale_symbol,sale_name,sale_icon_url,venue,pool_id,quote_type,quote_symbol,sale_decimals,quote_decimals)`;
}
const listedPoolSource = fromCatalog(() => trackedPoolSource(trackedPoolCoins()));

/**
 * Each row's coin and quote names, looked up by key. Joined plainly, the names are read whole for every join: about
 * 14,000 coins, four times over, for a list of sixty. `OFFSET 0` keeps the lookup per row: 3 ms against 49 for sixty
 * coins, the same at 2,000 and 229 against 159 at 5,000 (production, 2026-12-31). So not for a list of every curve.
 */
const namedPerRow = (coin: string, quote: string) => [[coin, "m"], [quote, "q"]].map(([key, alias]) => `CROSS JOIN LATERAL (
      SELECT named.symbol,named.name,named.icon_url,named.decimals FROM chain_read_v1.coin_metadata named WHERE named.coin_type=${key} OFFSET 0
    ) ${alias}`).join("\n    ");
/** The same names for a list that can hold every curve. */
const namedAtOnce = (coin: string, quote: string) => `JOIN chain_read_v1.coin_metadata m ON m.coin_type=${coin}
    JOIN chain_read_v1.coin_metadata q ON q.coin_type=${quote}`;

/**
 * Bonding curves still filling (`live`, `migration_ready`): blast-infra
 * creates a launch vault only when a curve migrates, so these have none yet.
 * The opening round is left out: its price is not public until it closes.
 * Their source lifecycle is `migrated` like every listed coin (it means
 * "has a market"); the curve's own lifecycle reaches the item as
 * `HomeCoin.curve.lifecycle` through the facts read. `where` narrows them;
 * `columns` adds more (New: the curve's creation as `launched_ms`).
 */
const liveCurves = (where = "", columns = "", named = namedAtOnce) => `SELECT lp.coin_type AS sale_token,coalesce(m.symbol,m.name,lp.coin_type) AS sale_symbol,
      coalesce(m.name,m.symbol,lp.coin_type) AS sale_name,m.icon_url AS sale_icon_url,m.decimals AS sale_decimals,
      lp.venue,lp.pool_id,lp.quote_type,q.symbol AS quote_symbol,q.decimals AS quote_decimals,FALSE AS tracked_pool_only,
      lp.created_checkpoint,NULL AS created_tx_slot,NULL AS created_event_slot,NULL AS vault_id${columns}
    FROM chain_read_v1.pools lp
    ${named("lp.coin_type", "lp.quote_type")}
    WHERE lp.venue='blast_curve' AND ${liveOriginSql("lp.coin_type", "lp.quote_type")} AND lp.lifecycle IN ('live','migration_ready')
      AND m.decimals IS NOT NULL AND q.decimals IS NOT NULL AND q.symbol IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM chain_read_v1.vaults v WHERE v.meme_type=lp.coin_type AND v.origin_kind='launch')${where}`;

/** Presales retain priority even when hidden, followed by the earliest eligible native launch vault. */
function homeCoinSources(extraSources: string): string {
  return `(SELECT p.presale_id AS source_id,p.presale_id,p.sale_token,p.sale_symbol,p.sale_name,p.sale_icon_url,
  p.sale_decimals,p.lifecycle,p.venue,p.pool_id,p.quote_type,p.quote_symbol,p.quote_decimals,
  p.start_ms,p.end_ms,p.raise_target,p.total_commitments,p.participants,FALSE AS tracked_pool_only
  FROM ${SHOWN_PRESALES} p
  UNION ALL
  (SELECT DISTINCT ON (c.sale_token) c.sale_token,NULL::text,c.sale_token,c.sale_symbol,c.sale_name,c.sale_icon_url,
    c.sale_decimals,'migrated'::text,c.venue,c.pool_id,c.quote_type,c.quote_symbol,c.quote_decimals,
    NULL::bigint,NULL::bigint,NULL::numeric,NULL::numeric,NULL::bigint,c.tracked_pool_only
  FROM (
    SELECT v.meme_type AS sale_token,coalesce(m.symbol,m.name,v.meme_type) AS sale_symbol,
      coalesce(m.name,m.symbol,v.meme_type) AS sale_name,m.icon_url AS sale_icon_url,m.decimals AS sale_decimals,
      v.venue,v.pool_id,v.quote_type,q.symbol AS quote_symbol,q.decimals AS quote_decimals,
      FALSE AS tracked_pool_only,v.created_checkpoint,v.created_tx_slot,v.created_event_slot,v.vault_id
    FROM chain_read_v1.vaults v
    ${namedPerRow("v.meme_type", "v.quote_type")}
    WHERE v.origin_kind='launch' AND ${liveOriginSql("v.meme_type", "v.quote_type")} AND m.decimals IS NOT NULL AND q.decimals IS NOT NULL AND q.symbol IS NOT NULL
    ${extraSources}
  ) c
  WHERE ${liveCoinSql("c.sale_token")}
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token=c.sale_token)
  ORDER BY c.sale_token,c.tracked_pool_only,c.created_checkpoint,c.created_tx_slot,c.created_event_slot,c.vault_id))`;
}

/** The feed covers launch vaults and shown presales. */
export const HOME_COIN_SOURCES = homeCoinSources("");
/** A single Blast coin's market and fills are public as soon as its curve
 * opens. Keep tracked-only pools out because their trades are partial. */
export const HOME_MARKET_COIN_SOURCES = homeCoinSources(`UNION ALL ${liveCurves()}`);
/**
 * Discover's whole list: presales, launch vault coins and tracked pools with
 * partial market coverage. Live curves stay out: there are about a thousand,
 * mostly dust, and the facts and window reads cost per coin (#71 timed out).
 */
export const homeDiscoverCoinSources = fromCatalog(() => homeCoinSources(listedPoolSource()));
/**
 * Home's Trending list (a Trending order, `isTrendingSort`, with `presales=1`): Discover's whole
 * list plus the live curves someone traded in the window. `tradedIn` is that
 * test on the curve's coin (`lp.coin_type`), one probe of the activity
 * coin index per live curve, so the per-coin reads see only the few traded
 * curves, never the idle thousand.
 */
export const homeTrendingCoinSources = (tradedIn: string) =>
  homeCoinSources(`UNION ALL ${liveCurves(`\n      AND ${tradedIn}`, "", namedPerRow)}\n    ${listedPoolSource()}`);
/** Reads by id (saved coins, a page's coins) also find a live curve; the id filter reaches every branch. */
export const homeListCoinSources = fromCatalog(() => homeCoinSources(`UNION ALL ${liveCurves()}\n    ${listedPoolSource()}`));

/** A single market or holder page. Preserve the same hidden-presale and vault precedence as lists. */
export const homeExactCoinSources = fromCatalog(() => (exactPools().length
  ? homeCoinSources(`UNION ALL ${liveCurves()}\n    ${trackedPoolSource(poolDetails())}`)
  : homeListCoinSources()));

/**
 * The curated coins among `keys` with a kept price and no market of their own here (SUI and the other coins
 * in `ecosystemListCoins`), in the columns of `homeCoinSources`; null when none is asked for. No venue and no
 * pool, so such a row carries no volume, holders or market cap and cannot be traded from it. Only the facts of
 * coins read by id add these rows (`priceOnly` on an `ids` scope), so no list, rank, trade tape or promotion
 * ever sees one, and only when nothing else here lists the coin (`priceOnlySql`).
 */
export function priceOnlyCoinSource(keys: readonly string[]): string | null {
  const coins = priceOnlyCoins().filter((coin) => keys.includes(coin.coinType));
  if (coins.length === 0) return null;
  const usdc = usdcPoolQuote();
  const quote = `${listText(usdc.coinType)}::text,${listText(usdc.symbol)}::text,${usdc.decimals}`;
  return coins.map((coin) => {
    const [coinType, symbol, name, icon] = [coin.coinType, coin.symbol, coin.name, coin.logoUrl].map((value) => `${listText(value)}::text`);
    return `SELECT ${coinType},NULL::text,${coinType},${symbol},${name},${icon},${coin.decimals},'migrated'::text,''::text,NULL::text,${quote},
      NULL::bigint,NULL::bigint,NULL::numeric,NULL::numeric,NULL::bigint,TRUE
      WHERE ${priceOnlySql(coinType!)}`;
  }).join("\n    UNION ALL ");
}

/** Curated coins no tracked pool covers. A pool registered from the environment is a market too. */
const priceOnlyCoins = fromCatalog(() => ecosystemListCoins().filter((coin) => !isExactPoolCoin(coin.coinType)));
export const isPriceOnlyCoin = (coinType: string): boolean => priceOnlyCoins().some((coin) => coin.coinType === coinType);

/**
 * The indexer keeps a price for `coin` (a literal or a parameter, never a join key), from any source and of any age,
 * and the coin has no presale, launch vault or curve of its own (test launches included): those answer for it instead.
 */
export const priceOnlySql = (coin: string): string => `(EXISTS (SELECT 1 FROM chain_read_v1.prices kept WHERE kept.coin_type = ${coin})
      AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales sold WHERE sold.sale_token = ${coin})
      AND NOT EXISTS (SELECT 1 FROM chain_read_v1.vaults v WHERE v.meme_type = ${coin} AND v.origin_kind = 'launch')
      AND NOT EXISTS (SELECT 1 FROM chain_read_v1.pools curve WHERE curve.coin_type = ${coin} AND curve.venue = 'blast_curve'))`;

/** A curve's (`lp`, quote `q`) target is dust at its quote's price; a quote with no price is not (unknown is not small). */
const dustTargetSql = `EXISTS (SELECT 1 FROM ${chainPriceOf("lp.quote_type")} qp
        WHERE lp.graduation_target / 10::numeric ^ q.decimals * qp.usd_price < ${HOME_DUST_USD})`;

/** How many curves Graduating lists at most: two pages of the largest page size. */
export const HOME_CLOSEST_CURVES = 2 * HOME_PAGE_MAX;

/**
 * Discover's Graduating list (`stage=almost`): the live curves
 * and curves ready to migrate nearest their target, no fixed line. Curves
 * with a buy or sell in the last 24 hours come first (`tradedIn`, one probe
 * of the activity coin index per live curve, as Trending's), so a dormant
 * curve never tops a live one; then the rest. Each group runs by the
 * view's reserve over target, and only the first `HOME_CLOSEST_CURVES`
 * reach the per-coin reads, which see a bounded set however many curves
 * exist; `curveOf` then computes each percent through the SDK, and the
 * rank orders them the same way (`recentlyTraded`). Before the limit,
 * the curves the rank would drop anyway are left out, so none takes a slot:
 * test-SUI curves, curves with no target (no percent), and curves whose
 * target is dust at the quote's price (`isBlastDust`; a quote with no price
 * stays, unknown is not small). The dust test on market cap still runs
 * after the facts read, so the list can end a few short of the limit. Same
 * columns as `homeCoinSources`, plus `recently_traded`.
 */
export const homeClosestCurveSources = (tradedIn: string, testQuote: string) => `(SELECT c.source_id,c.presale_id,c.sale_token,c.sale_symbol,c.sale_name,c.sale_icon_url,
  c.sale_decimals,c.lifecycle,c.venue,c.pool_id,c.quote_type,c.quote_symbol,c.quote_decimals,
  c.start_ms,c.end_ms,c.raise_target,c.total_commitments,c.participants,c.tracked_pool_only,c.recently_traded
  FROM (SELECT DISTINCT ON (c.sale_token) c.sale_token AS source_id,NULL::text AS presale_id,c.sale_token,c.sale_symbol,c.sale_name,c.sale_icon_url,
    c.sale_decimals,'migrated'::text AS lifecycle,c.venue,c.pool_id,c.quote_type,c.quote_symbol,c.quote_decimals,
    NULL::bigint AS start_ms,NULL::bigint AS end_ms,NULL::numeric AS raise_target,NULL::numeric AS total_commitments,NULL::bigint AS participants,
    c.tracked_pool_only,c.recently_traded,c.filled
    FROM (${liveCurves(`
      AND lp.quote_type IS DISTINCT FROM ${testQuote}
      AND (lp.lifecycle='migration_ready' OR lp.graduation_target > 0)
      AND NOT ${dustTargetSql}`, `,
      ${tradedIn} AS recently_traded,
      CASE WHEN lp.lifecycle='migration_ready' THEN 1 ELSE lp.quote_reserve / nullif(lp.graduation_target, 0) END AS filled`)}) c
    WHERE NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token=c.sale_token)
    ORDER BY c.sale_token,c.created_checkpoint,c.pool_id) c
  ORDER BY c.recently_traded DESC,c.filled DESC NULLS LAST,c.sale_token
  LIMIT ${HOME_CLOSEST_CURVES})`;

const fillingCurves = (extra = "", columns = "") => `(SELECT DISTINCT ON (c.sale_token) c.sale_token AS source_id,NULL::text AS presale_id,c.sale_token,c.sale_symbol,c.sale_name,c.sale_icon_url,
  c.sale_decimals,'migrated'::text AS lifecycle,c.venue,c.pool_id,c.quote_type,c.quote_symbol,c.quote_decimals,
  NULL::bigint AS start_ms,NULL::bigint AS end_ms,NULL::numeric AS raise_target,NULL::numeric AS total_commitments,NULL::bigint AS participants,c.tracked_pool_only${extra}
  FROM (${liveCurves(`
      AND (lp.lifecycle='migration_ready' OR lp.graduation_target > 0)`, columns)}) c
  WHERE ${liveCoinSql("c.sale_token")}
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token=c.sale_token)
  ORDER BY c.sale_token,c.created_checkpoint,c.pool_id)`;

/**
 * Every bonding curve still filling, whatever its age: what a filtered app Home picks New and Bonding
 * from, so a filter reaches every coin of the lane (about a thousand on 2026-12-23, 40 new ones in two
 * weeks). A curve with no target has no progress and is in neither lane. Same columns as `homeCoinSources`.
 */
export const HOME_FILLING_CURVE_SOURCES = fillingCurves();

/** How many curves each side of the line keeps: twice a lane's rows, so the market-cap dust test can drop some and still leave 20. */
const LANE_CURVES = 2 * APP_HOME_COLUMN_ROWS;
/**
 * The first `LANE_CURVES` of those curves on each side of `APP_HOME_BONDING_MIN_BPS`, in the lanes' own orders
 * (`compareNewProgress`, `compareBondingProgress`): what the app Home reads without a filter, so the per-coin reads see
 * at most 85 curves however many exist: New's newest launches (`APP_HOME_NEWEST_SEATS`) come too, however empty. A curve whose target is dust takes no place in Bonding, where the lane drops it.
 */
export const HOME_LANE_CURVE_SOURCES = `(SELECT f.source_id,f.presale_id,f.sale_token,f.sale_symbol,f.sale_name,f.sale_icon_url,
  f.sale_decimals,f.lifecycle,f.venue,f.pool_id,f.quote_type,f.quote_symbol,f.quote_decimals,
  f.start_ms,f.end_ms,f.raise_target,f.total_commitments,f.participants,f.tracked_pool_only
  FROM (
    SELECT c.*,row_number() OVER (PARTITION BY c.progress_bps >= ${APP_HOME_BONDING_MIN_BPS}
      ORDER BY c.progress_bps DESC,CASE WHEN c.progress_bps < ${APP_HOME_BONDING_MIN_BPS} THEN c.launched_ms END DESC NULLS LAST,c.source_id COLLATE "C") AS place,
      row_number() OVER (PARTITION BY c.progress_bps >= ${APP_HOME_BONDING_MIN_BPS} ORDER BY c.launched_ms DESC NULLS LAST,c.progress_bps DESC,c.source_id COLLATE "C") AS newest
    FROM ${fillingCurves(",c.launched_ms,c.progress_bps,c.dust_target", `,lp.created_at_ms AS launched_ms,${dustTargetSql} AS dust_target,
      CASE WHEN lp.lifecycle='migration_ready' THEN 10000 ELSE div(lp.quote_reserve * 10000, nullif(lp.graduation_target, 0)) END AS progress_bps`)} c
    WHERE c.progress_bps < ${APP_HOME_BONDING_MIN_BPS} OR NOT c.dust_target
  ) f
  WHERE f.place <= ${LANE_CURVES} OR (f.newest <= ${APP_HOME_NEWEST_SEATS} AND f.progress_bps < ${APP_HOME_BONDING_MIN_BPS}))`;

/**
 * Discover's New list (`stage=new`): the coins launched after `from` (a
 * bigint SQL expression), newest first, at most `HOME_NEW_LIMIT`. A live
 * curve and a curve coin that migrated count from their curve's creation, a
 * sale from its migration: the `launched_ms` the facts read gives each, so
 * the age filter agrees with this cut. Catalog coins never launched here.
 * Test-SUI markets are cut before the limit, so they never take a place.
 * Same columns as `homeCoinSources`; the per-coin reads see only these.
 */
export const homeNewCoinSources = (from: string) => `(SELECT n.source_id,n.presale_id,n.sale_token,n.sale_symbol,n.sale_name,n.sale_icon_url,
  n.sale_decimals,n.lifecycle,n.venue,n.pool_id,n.quote_type,n.quote_symbol,n.quote_decimals,
  n.start_ms,n.end_ms,n.raise_target,n.total_commitments,n.participants,n.tracked_pool_only
  FROM (
  SELECT p.presale_id AS source_id,p.presale_id,p.sale_token,p.sale_symbol,p.sale_name,p.sale_icon_url,
    p.sale_decimals,p.lifecycle,p.venue,p.pool_id,p.quote_type,p.quote_symbol,p.quote_decimals,
    p.start_ms,p.end_ms,p.raise_target,p.total_commitments,p.participants,FALSE AS tracked_pool_only,lc.migrated_ms AS launched_ms
  FROM ${PUBLIC_PRESALES} p
  CROSS JOIN LATERAL (
    SELECT max(l.timestamp_ms) AS migrated_ms FROM chain_read_v1.presale_lifecycle l WHERE l.presale_id = p.presale_id AND l.state = 'migrated'
  ) lc
  WHERE p.lifecycle = 'migrated' AND lc.migrated_ms > ${from}
  UNION ALL
  (SELECT DISTINCT ON (c.sale_token) c.sale_token,NULL::text,c.sale_token,c.sale_symbol,c.sale_name,c.sale_icon_url,
    c.sale_decimals,'migrated'::text,c.venue,c.pool_id,c.quote_type,c.quote_symbol,c.quote_decimals,
    NULL::bigint,NULL::bigint,NULL::numeric,NULL::numeric,NULL::bigint,c.tracked_pool_only,c.launched_ms
  FROM (
    SELECT v.meme_type AS sale_token,coalesce(m.symbol,m.name,v.meme_type) AS sale_symbol,
      coalesce(m.name,m.symbol,v.meme_type) AS sale_name,m.icon_url AS sale_icon_url,m.decimals AS sale_decimals,
      v.venue,v.pool_id,v.quote_type,q.symbol AS quote_symbol,q.decimals AS quote_decimals,
      FALSE AS tracked_pool_only,v.created_checkpoint,v.created_tx_slot,v.created_event_slot,v.vault_id,lp.created_at_ms AS launched_ms
    FROM chain_read_v1.vaults v
    JOIN chain_read_v1.pools lp ON lp.coin_type=v.meme_type AND lp.venue='blast_curve' AND lp.created_at_ms > ${from}
    ${namedPerRow("v.meme_type", "v.quote_type")}
    WHERE v.origin_kind='launch' AND ${liveOriginSql("v.meme_type", "v.quote_type")} AND m.decimals IS NOT NULL AND q.decimals IS NOT NULL AND q.symbol IS NOT NULL
    UNION ALL ${liveCurves(`
      AND lp.created_at_ms > ${from}`, ",lp.created_at_ms AS launched_ms")}
  ) c
  WHERE ${liveCoinSql("c.sale_token")}
    AND NOT EXISTS (SELECT 1 FROM chain_read_v1.presales p WHERE p.sale_token=c.sale_token)
  ORDER BY c.sale_token,c.created_checkpoint,c.created_tx_slot,c.created_event_slot,c.vault_id)
  ) n
  ORDER BY n.launched_ms DESC,n.source_id
  LIMIT ${HOME_NEW_LIMIT})`;
