import { addExact, exactDecimal, ZERO_EXACT } from "@blast/core/lib/exact-amount.ts";
import { z } from "zod";

import { assertChainReadThroughViews, throughViews } from "@blast/core/modules/database/modules.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { PresaleTermsReader } from "@blast/core/modules/presale/terms/index.ts";
import {
  HOME_COIN_ALL_TRADERS_PARAM,
  HOME_COIN_INSIGHTS_PARAM,
  HOME_HOLDER_AVERAGE_BUY_PARAM,
  HOME_HOLDER_BUYS_PARAM,
  HOME_HOLDER_WALLET_PARAM,
  HOME_HOLDER_EXITS_PARAM,
  HOME_HOLDER_RECEIVED_PARAM,
  HOME_HOLDER_WHY_PARAM,
  HOME_HOLDERS_DEFAULT,
  HOME_HOLDERS_MAX,
  type HomeHolderPosition,
  type HomeHoldersPage,
} from "@blast/core/modules/social/contracts/coin-market.ts";
import type { CostBasisFigures } from "@blast/core/modules/social/contracts/portfolio.ts";
import { atomsOf } from "@blast/core/modules/social/portfolio/cost-book.ts";
import { atomsToUsd, isFreshPrice, type PortfolioPrice } from "@blast/core/modules/social/portfolio/read.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { activityOfAnyEntrySql, addressesOfAccountsSql } from "@blast/core/modules/social/presales/sql.ts";
import { SHOWN_PRESALES } from "@blast/core/modules/social/read-model/chain-presales.ts";
import { namedOwnerSql, namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { readTrackedPoolMarket } from "@blast/server/modules/launchpad-market/legacy-fdv.ts";
import { optionalSource } from "@blast/server/modules/social/optional-source.ts";
import { socialParameter, socialSingle } from "@blast/server/modules/social/route-kit/validation.ts";

import { actorOf, shareBps } from "@blast/server/modules/social/home/aggregate.ts";
import { isExactPoolCoin } from "@blast/server/config/exact-pool.ts";
import { readPeople, readTopHolders, serviceOf, trackedPoolPrice, type BoundedRead, type HolderRow } from "@blast/server/modules/social/home/coins.ts";
import { homeExactCoinSources } from "@blast/server/modules/social/home/sources.ts";
import { readCoinInsights } from "./coin-insights.ts";
import { settledFills, type HolderFill } from "./holder-fills.ts";
import { readHomeBounds } from "@blast/server/modules/social/home/sql.ts";
import { readAsOf } from "@blast/server/modules/social/items/as-of.ts";
import {
  ACCOUNTING_COMPLETE_SQL,
  ACCOUNTING_FLOW_JOIN_SQL,
  COST_BASIS_KINDS,
  COST_BASIS_ROWS_PER_WALLET,
  boughtAtoms,
  coinBasisFigures,
  coinBoughtUsd,
  coinExitFigures,
  costBasisBook,
  isAccounted,
  type CostBasisBook,
  type CostBasisRow,
} from "@blast/server/modules/social/portfolio/cost-basis.ts";
import { ROUTE_FEE } from "@blast/core/modules/social/read-model/trade-leftover.ts";
import { ADDED_UP_UNRESOLVED, EXCLUDE_BUY_FEE, SIGNED_TRADE, TRADE_PAYMENT_JOINS, TRADE_USD } from "@blast/server/modules/social/portfolio/trade-evidence.ts";
import { quotePerToken } from "@blast/server/modules/social/presales/quote-price.ts";

/**
 * Redesign gap 3: the coin's largest holders with each one's cost basis
 * (`HomeHoldersPage`, `contracts/coin-market.ts`).
 *
 * - **Holders** are Home's (`readTopHolders`): `chain_read_v1.coin_balances`
 *   now, the sale's object and pools left out. An account that shares its
 *   portfolio is one holder, its named wallets summed; every other wallet is
 *   a holder of its own.
 * - **Basis** is the portfolio's rule (`portfolio/cost-basis.ts`, R3-32: the
 *   figures a wallet's Positions table shows), applied to each holder on its
 *   own: an account over every wallet the naming rule gives it (a transfer
 *   between its wallets changes nothing), an unnamed wallet over itself.
 * - **Exits** (`exits=1`) come from the same ledger rows: what each holder
 *   sold and the dollars it got. No statement is added.
 * - **Naming.** Every holder's figures are answered: what is on chain is
 *   public (Jose, 2026-12-18). Only the link from a wallet to an account is
 *   not: a row is named only for an account that shares its portfolio
 *   (`portfolio_public`), as the wallet page names one. Another account's
 *   wallets are unnamed rows, each with its own figures and no why, so no
 *   answer joins them to each other or to the account.
 * - **Bounded.** One ledger statement for the page's wallets: per wallet a
 *   range of blast-infra's `(actor, timestamp_ms DESC)` index read oldest
 *   first, kept to this coin, at most `COST_BASIS_ROWS_PER_WALLET + 1` rows;
 *   a wallet over the cap makes its holder's basis unknown, never wrong.
 * - **Coins.** A sale's coin, and any coin launched on a Blast curve, filling
 *   or graduated: the indexer logs every trade of those. A coin with neither
 *   (a tracked pool's) has only some of its trades logged, so its holders
 *   answer the unknown basis and exits rather than a low total.
 * - **One chain state.** The bounds are read first and every balance after
 *   them. The market pipeline commits balances, trades and its watermark
 *   together, so a holder with a trade past the market bound, or a claim
 *   past either bound, answers the unknown basis and exits (read beside
 *   the ledger; it also finds a wallet the trade emptied, whose balance row
 *   is gone). A transfer past the bound changes no trade history, so the
 *   figures match what the next read finds.
 * - **Thesis.** A named holder's `why`: its latest active why on one of its
 *   own posts about the coin (a commit, claim or trade the naming rule
 *   attributes to it now), as its theses and the coin's discussion count
 *   them. Only a named row carries one; an unnamed wallet has none. With `why=1` it
 *   also answers the post that why is on, when it was written and that post's
 *   rockets, so the row can carry a why the way the coin's theses do.
 */

const limitSchema = z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).pipe(z.number().max(HOME_HOLDERS_MAX));

// Rank within the bounded, grouped snapshot. Never expose the internal account ID as a cursor.
export function parseAfterRank(params: URLSearchParams): number | undefined {
  const name = "after_rank";
  if (!params.has(name)) return undefined;
  return socialParameter(z.string().regex(/^(0|[1-9][0-9]{0,2})$/).transform(Number), socialSingle(params, name), name);
}

export function parseCoinInsights(params: URLSearchParams): boolean {
  return socialParameter(z.literal("1").nullable(), socialSingle(params, HOME_COIN_INSIGHTS_PARAM), HOME_COIN_INSIGHTS_PARAM) !== null;
}

/** `all_traders`, at most once and only `1`: rank unnamed wallets beside the accounts that share their portfolio. */
export function parseAllTraders(params: URLSearchParams): boolean {
  const name = HOME_COIN_ALL_TRADERS_PARAM;
  return socialParameter(z.literal("1").nullable(), socialSingle(params, name), name) !== null;
}

/** `exits`, at most once and only `1`: add what each holder sold (`sold_atoms`, `proceeds_usd`). */
export function parseHoldersExits(params: URLSearchParams): boolean {
  return socialParameter(z.literal("1").nullable(), socialSingle(params, HOME_HOLDER_EXITS_PARAM), HOME_HOLDER_EXITS_PARAM) !== null;
}

/** `why`, at most once and only `1`: add the why's post, time and rockets. */
export function parseHoldersWhy(params: URLSearchParams): boolean {
  return socialParameter(z.literal("1").nullable(), socialSingle(params, HOME_HOLDER_WHY_PARAM), HOME_HOLDER_WHY_PARAM) !== null;
}

/** `buys`, at most once and only `1`: add what each holder paid for its buys (`bought_usd`) and when it first bought (`first_buy_ms`). */
export function parseHoldersBuys(params: URLSearchParams): boolean {
  return socialParameter(z.literal("1").nullable(), socialSingle(params, HOME_HOLDER_BUYS_PARAM), HOME_HOLDER_BUYS_PARAM) !== null;
}

/** `received`, at most once and only `1`: add how much of each holding somebody sent (`received_atoms`). */
export function parseHoldersReceived(params: URLSearchParams): boolean {
  return socialParameter(z.literal("1").nullable(), socialSingle(params, HOME_HOLDER_RECEIVED_PARAM), HOME_HOLDER_RECEIVED_PARAM) !== null;
}

export function parseHolderWallet(params: URLSearchParams): boolean {
  const name = HOME_HOLDER_WALLET_PARAM;
  return socialParameter(z.literal("1").nullable(), socialSingle(params, name), name) !== null;
}

export function parseHoldersAverageBuy(params: URLSearchParams): boolean {
  const name = HOME_HOLDER_AVERAGE_BUY_PARAM;
  return socialParameter(z.literal("1").nullable(), socialSingle(params, name), name) !== null;
}

/** `limit`, at most once, 1 to `HOME_HOLDERS_MAX` (default `HOME_HOLDERS_DEFAULT`). */
export function parseHoldersLimit(params: URLSearchParams): number {
  const values = params.getAll("limit");
  if (values.length === 0) return HOME_HOLDERS_DEFAULT;
  return socialParameter(limitSchema, values.length === 1 ? values[0] : null, "limit");
}

/**
 * $1 coin type: the coin's identity and price. Every coin Home lists by id has holders here: a shown sale, a
 * launch vault coin, a curve still filling or a tracked pool (`homeExactCoinSources`). A coin of a hidden sale
 * stays unknown. The lookup is by the source's id (its shown sale's id, else the coin type), as Home's saved coins
 * read it: Postgres pushes that filter into every branch, a filter on `sale_token` it applies only after reading
 * every vault and curve. `sale_token = $1` stays beside it so the price, curve and supply joins read one coin.
 * A coin without a sale takes its live supply, else its total, else (a tracked pool coin) the node's circulating
 * supply, as Home's top 10 does.
 */
export const coinSql = fromCatalog(() => throughViews(`SELECT c.presale_id, c.sale_token AS coin_type, c.sale_decimals::int AS sale_decimals, c.pool_id, c.lifecycle,
    trim_scale(pr.usd_price)::text AS price_usd, pr.as_of_ms::text AS price_as_of_ms,
    coalesce(cs.supply, cs.total_supply, ps.total_supply)::text AS supply, lp.pool_id AS launch_id, c.tracked_pool_only
  FROM ${homeExactCoinSources()} c
  LEFT JOIN ${displayPriceOf("c.sale_token")} pr ON TRUE
  LEFT JOIN chain_read_v1.pools lp ON c.presale_id IS NULL AND lp.coin_type = c.sale_token AND lp.venue = 'blast_curve'
  LEFT JOIN chain_read_v1.coins cs ON c.presale_id IS NULL AND cs.coin_type = c.sale_token
  LEFT JOIN chain_read_v1.presale_coin_supply ps ON c.presale_id IS NOT NULL AND ps.coin_type = c.sale_token
  WHERE c.source_id = coalesce((SELECT p.presale_id FROM ${SHOWN_PRESALES} p WHERE p.sale_token = $1 LIMIT 1), $1)
    AND c.sale_token = $1
  LIMIT 1`));

export type CoinRow = Readonly<{ presale_id: string | null; coin_type: string; sale_decimals: number; pool_id: string | null; lifecycle: string; price_usd: string | null; price_as_of_ms: string | null; supply: string | null; launch_id: string | null; tracked_pool_only: boolean }>;

/** $1 account ids: those that share their portfolio. Read on the primary, inside `CONSENT_SQL`. */
const SHARING_SQL = `SELECT a.account_id::text AS account_id FROM social_accounts a
  WHERE a.account_id = ANY($1::uuid[]) AND a.portfolio_public AND a.privacy <> 'private'`;

/** $1 account ids, $2 the clock: every wallet the naming rule's owners view gives each (`social_wallet_owners`, by key), named by then. */
export const ACCOUNT_WALLETS_SQL = `SELECT n.account_id::text AS account_id, n.address, ceil(n.named_from_ms)::bigint::text AS named_from_ms
  FROM (${namedWalletsOfSql(`ARRAY(SELECT w.address FROM (${addressesOfAccountsSql("$1::uuid[]")}) w)`)}) n
  WHERE n.named_from_ms <= $2::bigint AND n.account_id = ANY($1::uuid[])`;

/**
 * $1 account ids, $2 the clock: the sharing accounts (`SHARING_SQL`) with each wallet they name and since when
 * (`ACCOUNT_WALLETS_SQL`), a sharing account naming none on a row of null address. One statement on the
 * primary, so consent and the wallets and history it covers come from one snapshot: a read during a privacy
 * change never pairs an old naming date with a newer permission.
 */
export const CONSENT_SQL = `SELECT s.account_id, n.address, n.named_from_ms FROM (${SHARING_SQL}) s
  LEFT JOIN (${ACCOUNT_WALLETS_SQL}) n ON n.account_id = s.account_id`;

/**
 * $1 account ids, $2 the sale (null for a standalone vault coin), $3 the coin, $4 the kinds the request hides:
 * each account's latest active why (`social_whys_author_idx`) on its own post about the coin. The coin's posts
 * are the discussion's: whys stamped with the sale (0066, and trades since 0098), or unstamped on a trade of the
 * coin. Each candidate's activity row is one probe of the view's key, kept when the naming rule names its author
 * for it now.
 */
const latestWhysSql = (why: boolean) => `
  SELECT DISTINCT ON (w.author_account_id) w.author_account_id::text AS account_id, w.text${why ? `, w.entry_id,
    (EXTRACT(EPOCH FROM w.created_at) * 1000)::bigint::text AS created_at_ms` : ""}
  FROM social_whys w
  CROSS JOIN LATERAL (
    SELECT a.kind, a.actor, a.timestamp_ms AS occurred_at_ms, a.coin_type FROM chain_read_v1.activity a
    WHERE ${activityOfAnyEntrySql("w.entry_id")}
  ) e
  WHERE w.author_account_id = ANY($1::uuid[]) AND w.state = 'active'
    AND (w.presale_id = $2::text OR (w.presale_id IS NULL AND e.coin_type = $3::text))
    AND e.kind IN ('presale_commit', 'presale_claim', 'trade_buy', 'trade_sell') AND NOT (e.kind = ANY($4::text[]))
    AND ${namedOwnerSql("e")} = w.author_account_id
  ORDER BY w.author_account_id, w.created_at DESC, w.entry_id`;

/**
 * Two shapes, and the flagged one counts rockets in an outer query over the rows `DISTINCT ON` has
 * already cut down. Counting in the inner select list would run the subquery once per *candidate*
 * thesis -- every active why the listed holders hold on this coin -- and throw most of those
 * results away, because a target-list expression is computed on the scan's rows, before Unique.
 * Outside, it runs once per answered holder, which is what the count is for.
 *
 * The plain shape has no outer query and no subquery at all: PostgreSQL computes a selected
 * expression whether or not the caller reads it, so a reader that did not ask for `why=1` must not
 * pay for reaction counting on a read every open coin page makes. The why's text is answered either
 * way; only the post's id, its age and its rockets are behind the flag.
 */
export const HOLDER_WHYS_SQL = `
  SELECT p.account_id, p.text, p.entry_id, p.created_at_ms,
    (SELECT count(*)::int FROM social_reactions r WHERE r.entry_id = p.entry_id AND r.reaction = 'rocket') AS rockets
  FROM (${latestWhysSql(true)}
  ) p`;
export const HOLDER_WHYS_PLAIN_SQL = latestWhysSql(false);
assertChainReadThroughViews(HOLDER_WHYS_SQL);
assertChainReadThroughViews(HOLDER_WHYS_PLAIN_SQL);

/** The holder rewards of `coin` paid to the wallet `w`, as rows of the ledgers below ($4 rows per wallet): coins at no cost. */
const rewardRowsSql = (asset: string, coin: string, checkpoint: string) => `
    SELECT 'reward_paid', ${asset}, NULL::text, p.beneficiary, '0', p.meme_amount::text, NULL::text, '0',
      p.timestamp_ms, p.checkpoint, p.tx_slot, p.event_slot, 0, false, false
    FROM chain_read_v1.vault_reward_payouts p JOIN chain_read_v1.vaults v USING (vault_id)
    WHERE p.beneficiary = w.address AND v.meme_type = ${coin} AND p.meme_amount > 0 AND p.checkpoint <= ${checkpoint}
    ORDER BY p.timestamp_ms, p.checkpoint, p.tx_slot, p.event_slot
    LIMIT $4`;

/**
 * $1 wallets, $2 the sale, $3 the basis kinds, $4 rows per wallet, $5 and $6
 * the presale and market pipelines' committed checkpoints, $7 the sale's coin: each wallet's rows
 * of this sale in chain order (the portfolio's ledger, kept to one sale
 * inside the scan), bounded by the watermark as every Home read is, so the
 * basis never counts a trade the balances do not reflect yet. The sale is
 * one `coinSql` found in the shown coin sources, so no row of a hidden sale
 * is read and the scan carries no per-row shown-sale check. Every row is of
 * that one sale, so the sale is the book's key here (`asset_id`) and a commit
 * with no coin on it still pairs with the claim it paid for.
 */
export const HOLDER_LEDGER_SQL = `
  SELECT r.kind, r.asset_id, r.presale_id, r.actor, r.quote_amount, r.coin_amount, r.quote_refund, r.usd_value, r.timestamp_ms::text AS timestamp_ms,
    r.checkpoint::text AS checkpoint, r.tx_slot::text AS tx_slot, r.route_fee, r.signed_trade,
    ${ACCOUNTING_COMPLETE_SQL} AS accounting_complete
  FROM unnest((SELECT $1::text[])) AS w(address)
  CROSS JOIN LATERAL (SELECT * FROM ((
    SELECT a.kind, $2::text AS asset_id, a.presale_id, a.actor, coalesce(b.quote_amount, s.quote_amount, a.quote_amount)::text AS quote_amount,
      coalesce(b.coin_amount, a.coin_amount)::text AS coin_amount, a.quote_refund::text AS quote_refund, ${TRADE_USD}::text AS usd_value,
      a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part,
      ${ROUTE_FEE} AS route_fee, (${SIGNED_TRADE}) IS TRUE AS signed_trade
    FROM chain_read_v1.activity a
    ${TRADE_PAYMENT_JOINS}
    WHERE a.actor = w.address AND a.kind = ANY($3::text[])
      AND (a.presale_id = $2::text OR (a.presale_id IS NULL AND a.coin_type = $7::text))
      AND a.checkpoint <= CASE WHEN a.kind IN ('presale_commit', 'presale_claim') THEN $5::bigint ELSE $6::bigint END
      AND NOT ${ADDED_UP_UNRESOLVED} AND ${EXCLUDE_BUY_FEE}
    ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
    LIMIT $4) UNION ALL (${rewardRowsSql("$2::text", "$7::text", "$6::bigint")})) u
    ORDER BY u.timestamp_ms, u.checkpoint, u.tx_slot, u.event_slot, u.part LIMIT $4
  ) r
  ${ACCOUNTING_FLOW_JOIN_SQL}
  ORDER BY r.timestamp_ms, r.checkpoint, r.tx_slot, r.event_slot, r.part`;
assertChainReadThroughViews(HOLDER_LEDGER_SQL);

/**
 * $1 wallets, $2 the coin, $3 the basis kinds, $4 rows per wallet, $5 the market pipeline's committed checkpoint: the
 * same ledger for a coin launched on a curve. Its rows name no sale, so the coin is the book's key. Once it graduates,
 * trades outside the curve are read from balance changes, so each row carries the portfolio's completeness flag.
 */
export const CURVE_HOLDER_LEDGER_SQL = `
  SELECT r.kind, r.asset_id, r.presale_id, r.actor, r.quote_amount, r.coin_amount, r.quote_refund, r.usd_value, r.timestamp_ms::text AS timestamp_ms,
    r.checkpoint::text AS checkpoint, r.tx_slot::text AS tx_slot, r.route_fee, r.signed_trade,
    ${ACCOUNTING_COMPLETE_SQL} AS accounting_complete
  FROM unnest((SELECT $1::text[])) AS w(address)
  CROSS JOIN LATERAL (SELECT * FROM ((
    SELECT a.kind, a.coin_type AS asset_id, a.presale_id, a.actor, coalesce(b.quote_amount, s.quote_amount, a.quote_amount)::text AS quote_amount,
      coalesce(b.coin_amount, a.coin_amount)::text AS coin_amount, a.quote_refund::text AS quote_refund, ${TRADE_USD}::text AS usd_value,
      a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part,
      ${ROUTE_FEE} AS route_fee, (${SIGNED_TRADE}) IS TRUE AS signed_trade
    FROM chain_read_v1.activity a
    ${TRADE_PAYMENT_JOINS}
    WHERE a.actor = w.address AND a.coin_type = $2::text AND a.kind = ANY($3::text[]) AND a.checkpoint <= $5::bigint
      AND NOT ${ADDED_UP_UNRESOLVED} AND ${EXCLUDE_BUY_FEE}
    ORDER BY a.timestamp_ms, a.checkpoint, a.tx_slot, a.event_slot, a.part
    LIMIT $4) UNION ALL (${rewardRowsSql("$2::text", "$2::text", "$5::bigint")})) u
    ORDER BY u.timestamp_ms, u.checkpoint, u.tx_slot, u.event_slot, u.part LIMIT $4
  ) r
  ${ACCOUNTING_FLOW_JOIN_SQL}
  ORDER BY r.timestamp_ms, r.checkpoint, r.tx_slot, r.event_slot, r.part`;
assertChainReadThroughViews(CURVE_HOLDER_LEDGER_SQL);

/**
 * $1 wallets, $2 the coin, $3 the market bound's checkpoint, $4 the earlier bound's time, $5 the trade kinds, $6 the
 * sale (null for none), $7 the presale bound's checkpoint: the wallets whose balance and ledger may disagree, a trade
 * of the coin past the market bound or a claim of the sale past either bound (balances follow the market pipeline, a
 * claim in the ledger the presale one: a claim between them is in one and not the other), or a holder reward of the
 * coin past the market bound, which would pass for coins somebody sent. A row's time is its checkpoint's, so each
 * wallet reads only the `(actor, timestamp_ms)` range since then.
 */
export const MOVED_PAST_BOUND_SQL = `
  SELECT w.address AS actor FROM unnest((SELECT $1::text[])) AS w(address)
  WHERE EXISTS (
    SELECT 1 FROM chain_read_v1.activity a
    WHERE a.actor = w.address AND a.timestamp_ms >= $4::bigint
      AND ((a.coin_type = $2::text AND a.kind = ANY($5::text[]) AND a.checkpoint > $3::bigint)
        OR (a.presale_id = $6::text AND a.kind = 'presale_claim' AND a.checkpoint > LEAST($7::bigint, $3::bigint))))
  OR EXISTS (
    SELECT 1 FROM chain_read_v1.vault_reward_payouts p JOIN chain_read_v1.vaults v USING (vault_id)
    WHERE p.beneficiary = w.address AND p.checkpoint > $3::bigint AND v.meme_type = $2::text AND p.meme_amount > 0)`;
assertChainReadThroughViews(MOVED_PAST_BOUND_SQL);
const BALANCE_TRADE_KINDS = ["trade_buy", "trade_sell", "trade_unresolved"];

const isPresale = (row: Pick<CostBasisRow, "kind">) => row.kind === "presale_commit" || row.kind === "presale_claim";

/**
 * Dollars paid per whole token bought, over the buys and the presale claims, a claim at what its commitments paid
 * less its refund (the cost book's rule). Transfers and sales never enter either sum. Null when any purchase's
 * dollars or tokens are unknown, or none was made.
 */
export function averageBuyUsd(rows: readonly CostBasisRow[], decimals: number): string | null {
  if (boughtForNothing(payingFills(rows))) return null;
  let total = ZERO_EXACT;
  let atoms = 0n;
  for (const row of rows) {
    if (row.kind === "trade_unresolved") return null;
    // The book takes an amount it cannot read for none.
    if (row.kind === "presale_claim" && (atomsOf(row.coin_amount) === null || atomsOf(row.quote_refund) === null)) return null;
    if (row.kind !== "trade_buy") continue;
    const usd = exactDecimal(row.usd_value);
    if (!usd?.n || !row.coin_amount || !/^[1-9][0-9]*$/.test(row.coin_amount)) return null;
    total = addExact(total, usd);
    atoms += BigInt(row.coin_amount);
  }
  for (const claim of costBasisBook({ rows: rows.filter(isPresale), truncated: false }).presales.values()) {
    if (claim.unknown) return null;
    total = addExact(total, { n: claim.basis, scale: 18 });
    atoms += claim.tokens;
  }
  return quotePerToken(total.n, total.scale, atoms.toString(), decimals);
}

/** Basis per whole token: cents over tokens, twelve significant digits; null for an empty side. */
export function averageEntryUsd(basisUsd: string, heldAtoms: string, decimals: number): string | null {
  const cents = /^(0|[1-9][0-9]*)\.([0-9]{2})$/.exec(basisUsd);
  if (!cents) return null;
  return quotePerToken(BigInt(cents[1]! + cents[2]!), 2, heldAtoms, decimals);
}

/** One holder's why: its text, the post it is on, when it was written, and that post's rockets. */
type WhyRow = Readonly<{ account_id: string; text: string; entry_id: string; created_at_ms: string; rockets: number }>;

/** The three `why=1` fields, all null together when the holder has no why. */
function whyFields(row: WhyRow | null): Pick<HomeHolderPosition, "why_entry_id" | "why_at_ms" | "why_rockets"> {
  if (row === null) return { why_entry_id: null, why_at_ms: null, why_rockets: null };
  return { why_entry_id: row.entry_id, why_at_ms: Number(row.created_at_ms), why_rockets: row.rockets };
}

/** `hiddenKinds`: the activity kinds the request does not show (trades while trading is hidden); no why on one is a thesis, and hidden sells answer unknown exits. */
export type HoldersReadContext = Readonly<{
  nowMs: number;
  terms: PresaleTermsReader | null;
  hiddenKinds: readonly string[];
  /** The node's tracked pool supplies (shared, cached), for a tracked coin's shares when the index has no supply. */
  trackedPoolMarket?: typeof readTrackedPoolMarket;
  /** Add each holder's exits (`HOME_HOLDER_EXITS_PARAM`). */
  exits?: boolean;
  /** Add the part of each holding somebody sent (`HOME_HOLDER_RECEIVED_PARAM`). */
  received?: boolean;
  /** Add each holder's bought dollars and first buy (`HOME_HOLDER_BUYS_PARAM`). */
  buys?: boolean;
  /**
   * The primary, where a withdrawn portfolio is recorded first: who shares is read here, so a replica that has
   * not seen the withdrawal yet can never publish the figures. Production passes it (the route's
   * `ledgerDatabase`); only a test that reads one database leaves it out. Resolved inside the guarded read, so
   * a primary that cannot be reached withholds the figures rather than failing the page.
   */
  primary?: () => ReadableDatabase;
  /** Add the why's post, time and rockets (`HOME_HOLDER_WHY_PARAM`). */
  why?: boolean;
  averageBuy?: boolean;
  holderWallet?: boolean;
  afterRank?: number;
  insights?: boolean;
  /** Rank unnamed wallets too (`HOME_COIN_ALL_TRADERS_PARAM`). */
  allTraders?: boolean;
  boundedRead?: BoundedRead;
}>;

type AccountWallet = Readonly<{ account_id: string; address: string }>;
type ConsentRow = Readonly<{ account_id: string; address: string | null; named_from_ms: string | null }>;

/** `CONSENT_SQL`'s rows as the sharing accounts and the wallets they name, each with when it was named. */
function consentOf(rows: readonly ConsentRow[]) {
  const named = rows.flatMap(({ account_id, address, named_from_ms }) => (address === null || named_from_ms === null ? [] : [{ account_id, address, named_from_ms }]));
  return { sharing: new Set(rows.map((row) => row.account_id)), accountWallets: { rows: named } };
}

/** Each account's wallets as one comparable key. */
function walletKeys(wallets: readonly AccountWallet[]): ReadonlyMap<string, string> {
  const of = new Map<string, string[]>();
  for (const { account_id, address } of wallets) of.set(account_id, [...(of.get(account_id) ?? []), address]);
  return new Map([...of].map(([account, addresses]) => [account, addresses.sort().join(",")]));
}

/**
 * Each answered holder's wallets: a sharing account's named wallets, an
 * unnamed wallet itself. A wallet listed as a holder of its own (not named
 * now) keeps its own rows. An account's wallets are the ones the primary names
 * now (`accountWallets`), never the replica's grouping alone, so a wallet just
 * unlinked never lends its history to its former account. The shown balance
 * and rank come from the replica's grouping (`shownWallets`): an account whose
 * two sets differ, or that the primary names no wallet of, is absent, so its
 * figures never describe other wallets than its balance. An account that keeps
 * its portfolio private is never a row: `readTopHolders` lists its wallets
 * unnamed, each with its own figures.
 */
export function walletsOfHolders(
  rows: readonly Pick<HolderRow, "who" | "account_id" | "wallet">[],
  shared: ReadonlySet<string>,
  accountWallets: readonly AccountWallet[],
  shownWallets: readonly AccountWallet[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const named = walletKeys(accountWallets);
  const shown = walletKeys(shownWallets);
  const walletsOf = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.account_id === null) walletsOf.set(row.who, new Set([row.wallet]));
    else if (shared.has(row.account_id) && named.has(row.account_id) && named.get(row.account_id) === shown.get(row.account_id)) walletsOf.set(row.who, new Set());
  }
  for (const row of accountWallets) {
    if (!walletsOf.has(`w:${row.address}`)) walletsOf.get(`a:${row.account_id}`)?.add(row.address);
  }
  for (const [who, wallets] of walletsOf) if (wallets.size === 0) walletsOf.delete(who);
  return walletsOf;
}

/** `unknown`: the holders a wallet of which went past the cap or traded or claimed past the bounds, or with a trade that cannot establish a basis. */
type HolderLedgers = Readonly<{ rows: ReadonlyMap<string, readonly HolderFill[]>; unknown: ReadonlySet<string> }>;
/** What the ledger is read and keyed by: the sale, else the coin of a curve launch. */
type LedgerKey = Readonly<{ presaleId: string } | { curveCoin: string }>;

/** A public position today does not grant attribution of an acquisition made before linking or sharing. */
function filledBeforeNaming(fill: HolderFill, namedFrom: ReadonlyMap<string, number>) {
  return !(Number(fill.timestamp_ms) >= (namedFrom.get(fill.actor) ?? Infinity));
}

function acquiredBeforeNaming(holder: HolderRow, fills: readonly HolderFill[], namedFrom: ReadonlyMap<string, number>, kinds: readonly string[]) {
  return holder.account_id !== null && fills.some(fill => kinds.includes(fill.kind) && filledBeforeNaming(fill, namedFrom));
}

/**
 * The holder's average buy. A named holder's buy made before its naming withholds the figure; a presale it entered
 * or claimed before then is left out, that wallet's alone.
 */
function buyPriceOf(holder: HolderRow, fills: readonly HolderFill[], namedFrom: ReadonlyMap<string, number>, decimals: number) {
  if (holder.account_id === null) return averageBuyUsd(fills, decimals);
  if (acquiredBeforeNaming(holder, fills, namedFrom, ["trade_buy"])) return null;
  const hidden = new Set(fills.filter(fill => isPresale(fill) && filledBeforeNaming(fill, namedFrom)).map(saleWalletKey));
  return averageBuyUsd(fills.filter(fill => !isPresale(fill) || !hidden.has(saleWalletKey(fill))), decimals);
}

const ACQUISITION_KINDS = ["trade_buy", "presale_claim"];
/** The rows that paid for an acquisition: a claim spends commitments made before it. */
const PAYING_KINDS = [...ACQUISITION_KINDS, "presale_commit"];
const UNKNOWN_BUYS = Object.freeze({ bought_usd: null, first_buy_ms: null });

/** Whether the request hides buys or claims, which every bought figure would tell. */
const buysHidden = (context: HoldersReadContext) => ACQUISITION_KINDS.some((kind) => context.hiddenKinds.includes(kind));

/** When the holder first bought or claimed tokens of the coin; null when it never did. A refund-only claim delivered nothing. */
export function firstBuyMs(fills: readonly Pick<HolderFill, "kind" | "coin_amount" | "timestamp_ms">[]): number | null {
  let first: number | null = null;
  for (const fill of fills) {
    if (!ACQUISITION_KINDS.includes(fill.kind) || !fill.coin_amount || !/^[1-9][0-9]*$/.test(fill.coin_amount)) continue;
    const at = Number(fill.timestamp_ms);
    if (first === null || at < first) first = at;
  }
  return first;
}

type PayingFill = Pick<HolderFill, "kind" | "coin_amount" | "actor" | "presale_id" | "asset_id">;

/** A claim that delivered tokens, which its commitments paid for; a refund-only claim paid for nothing. */
function deliveredClaim(fill: PayingFill) {
  return fill.kind === "presale_claim" && (atomsOf(fill.coin_amount) ?? 0n) > 0n;
}

/** A wallet's commitments to a sale and the claim they pay, keyed as the cost book keys them. */
const saleWalletKey = (fill: PayingFill) => `${fill.presale_id ?? fill.asset_id}|${fill.actor}`;

/**
 * The rows that paid for what the holder holds: its buys, its claims that delivered tokens, and the
 * commitments of the same wallet and sale as such a claim. A refund-only claim, and a commitment it fully
 * refunded, acquired nothing, so neither decides the naming or the free-buy check.
 */
export function payingFills<F extends PayingFill>(fills: readonly F[]): readonly F[] {
  const claimed = new Set(fills.filter(deliveredClaim).map(saleWalletKey));
  return fills.filter(fill => fill.kind === "trade_buy" || deliveredClaim(fill) || (fill.kind === "presale_commit" && claimed.has(saleWalletKey(fill))));
}

/** A buy, or a commitment that paid for a claim, stamped at no dollars: unpriced, never free. */
function boughtForNothing(paying: readonly CostBasisRow[]) {
  return paying.some(fill => fill.kind !== "presale_claim" && exactDecimal(fill.usd_value)?.n === 0n);
}

/**
 * `buys=1`: the dollars paid for every buy and claim (`coinBoughtUsd`, the book the basis is read from, so a
 * holder whose figures are private or unknown answers null here too) and the first of them. Both null while
 * buys or claims are hidden, when a buy is stamped at no dollars, or when an acquisition or a commitment that
 * paid for one predates the account's naming. The first is the first ever, not the start of the current holding.
 */
function boughtFields(context: HoldersReadContext, row: HolderRow, book: CostBasisBook | null, fills: readonly HolderFill[], namedFrom: ReadonlyMap<string, number>, key: string) {
  if (!context.buys) return {};
  if (book === null || buysHidden(context)
    || boughtForNothing(payingFills(fills)) || acquiredBeforeNaming(row, payingFills(fills), namedFrom, PAYING_KINDS)) return UNKNOWN_BUYS;
  const bought = coinBoughtUsd(book, key);
  return bought === null ? UNKNOWN_BUYS : { bought_usd: bought, first_buy_ms: firstBuyMs(fills) };
}

function buyFields(context: HoldersReadContext, row: HolderRow, ledgers: HolderLedgers | null, namedFrom: ReadonlyMap<string, number>, decimals: number) {
  if (!context.averageBuy) return {};
  const fills = ledgers?.rows.get(row.who);
  if (!fills || buysHidden(context) || ledgers?.unknown.has(row.who)) return { average_buy_usd: null };
  return { average_buy_usd: buyPriceOf(row, fills, namedFrom, decimals) };
}

function ledgerKeyOf(coin: CoinRow): LedgerKey | null {
  if (coin.presale_id !== null) return { presaleId: coin.presale_id };
  return coin.launch_id === null ? null : { curveCoin: coin.coin_type };
}

/** Every answered holder's ledger rows of the coin; null when the read failed. */
async function readHolderLedgers(
  db: ReadableDatabase,
  key: LedgerKey,
  coinType: string,
  walletsOf: ReadonlyMap<string, ReadonlySet<string>>,
  bounds: Readonly<{ presaleCheckpoint: number; marketCheckpoint: number; marketClockMs?: number; presaleClockMs?: number }>,
): Promise<HolderLedgers | null> {
  const holderOfWallet = new Map<string, string>();
  for (const [who, wallets] of walletsOf) for (const wallet of wallets) holderOfWallet.set(wallet, who);
  if (holderOfWallet.size === 0) return { rows: new Map(), unknown: new Set() };
  let ledger: readonly HolderFill[];
  let moved: readonly Readonly<{ actor: string }>[];
  try {
    const wallets = [...holderOfWallet.keys()];
    const cap = COST_BASIS_ROWS_PER_WALLET + 1;
    const marketTime = bounds.marketClockMs ?? 0;
    const since = "presaleId" in key ? Math.min(marketTime, bounds.presaleClockMs ?? 0) : marketTime;
    [{ rows: ledger }, { rows: moved }] = await Promise.all([
      "presaleId" in key
        ? db.read<HolderFill>(HOLDER_LEDGER_SQL, [wallets, key.presaleId, [...COST_BASIS_KINDS], cap, bounds.presaleCheckpoint, bounds.marketCheckpoint, coinType])
        : db.read<HolderFill>(CURVE_HOLDER_LEDGER_SQL, [wallets, key.curveCoin, [...COST_BASIS_KINDS], cap, bounds.marketCheckpoint]),
      db.read<{ actor: string }>(MOVED_PAST_BOUND_SQL, [
        wallets, coinType, bounds.marketCheckpoint, since, BALANCE_TRADE_KINDS,
        "presaleId" in key ? key.presaleId : null, bounds.presaleCheckpoint,
      ]),
    ]);
  } catch {
    return null;
  }
  return holderLedgersOf(ledger, moved, holderOfWallet);
}

/** The ledger rows by holder, and the holders whose figures are unknown: a wallet past the cap, an unaccounted trade, or a wallet that traded or claimed past the bounds. */
function holderLedgersOf(
  ledger: readonly HolderFill[],
  moved: readonly Readonly<{ actor: string }>[],
  holderOfWallet: ReadonlyMap<string, string>,
): HolderLedgers {
  const rows = new Map<string, HolderFill[]>();
  const perWallet = new Map<string, number>();
  const unknown = new Set<string>();
  for (const row of ledger) perWallet.set(row.actor, (perWallet.get(row.actor) ?? 0) + 1);
  for (const row of settledFills(ledger)) {
    const who = holderOfWallet.get(row.actor)!;
    if (!isAccounted(row)) unknown.add(who);
    const own = rows.get(who);
    if (own) own.push(row);
    else rows.set(who, [row]);
  }
  for (const [wallet, count] of perWallet) if (count > COST_BASIS_ROWS_PER_WALLET) unknown.add(holderOfWallet.get(wallet)!);
  // The balances were read after the bounds: a trade or claim past them may be in a balance, never in the ledger they cap.
  for (const row of moved) unknown.add(holderOfWallet.get(row.actor)!);
  return { rows, unknown };
}

/** A coin's indexed supply, else (a tracked pool coin) the node's circulating supply from the shared cached read. */
export async function chainSupplyOf(coin: CoinRow, context: Pick<HoldersReadContext, "trackedPoolMarket">): Promise<string | null> {
  if (coin.supply !== null || !coin.tracked_pool_only || !context.trackedPoolMarket) return coin.supply;
  const markets = await optionalSource("tracked_pool_market", context.trackedPoolMarket, {});
  return markets[coin.coin_type]?.circulatingSupplyAtoms ?? null;
}

/** Match the exact-coin page even when the indexed tape has a different or stale price. */
async function holderMarket(coin: CoinRow, context: HoldersReadContext) {
  if (!coin.tracked_pool_only || !isExactPoolCoin(coin.coin_type)) {
    return { supply: await chainSupplyOf(coin, context), price: coin.price_usd, time: coin.price_as_of_ms };
  }
  const markets = context.trackedPoolMarket
    ? await optionalSource("tracked_pool_market", context.trackedPoolMarket, {})
    : null;
  const market = markets?.[coin.coin_type];
  const mark = trackedPoolPrice(coin.coin_type, market);
  return {
    supply: coin.supply ?? market?.circulatingSupplyAtoms ?? null,
    price: mark?.priceUsd ?? null,
    time: mark ? String(mark.asOfMs) : null,
  };
}

async function insightsOf(db: ReadableDatabase, coin: CoinRow, bounds: Awaited<ReturnType<typeof readHomeBounds>>, context: HoldersReadContext) {
  if (!context.insights) return {};
  if (coin.presale_id || !coin.launch_id || coin.tracked_pool_only) return { insights: null };
  if (context.hiddenKinds.some(kind => kind === "trade_buy" || kind === "trade_sell")) return { insights: null };
  return { insights: await readCoinInsights(db, coin, bounds, context.nowMs, context.boundedRead, context.allTraders === true) };
}

/** The average entry over the coins the holder bought, and with `received=1` how many somebody sent. */
function boughtPartFields(context: HoldersReadContext, row: HolderRow, book: CostBasisBook | null, figures: CostBasisFigures, key: string, decimals: number) {
  if (!book || !figures.basis_complete) return { average_entry_usd: null };
  const balance = BigInt(row.balance);
  const bought = boughtAtoms(book, key, balance);
  return {
    average_entry_usd: bought && figures.basis_usd !== null ? averageEntryUsd(figures.basis_usd, bought.toString(), decimals) : null,
    ...(context.received ? { received_atoms: (balance - bought).toString() } : {}),
  };
}

function holderPageSize(limit: number, afterRank?: number) {
  return afterRank === undefined ? limit : limit + 1;
}

function continuation(count: number, limit: number, afterRank?: number) {
  if (afterRank === undefined) return {};
  return { next_rank: count > limit ? afterRank + limit : null };
}

/** The coin's holders with their figures, or `not_found` when Home lists no such coin (`coinSql`). */
export async function readHomeHolders(db: ReadableDatabase, coinType: string, limit: number, context: HoldersReadContext): Promise<HomeHoldersPage> {
  const [bounds, asOf, coins] = await Promise.all([readHomeBounds(db, context.nowMs), readAsOf(db), db.read<CoinRow>(coinSql(), [coinType])]);
  if (!asOf) throw new SocialRouteError("service_unavailable");
  const coin = coins.rows[0];
  if (!coin) throw new SocialRouteError("not_found");
  const presaleId = coin.presale_id;
  const ledgerKey = ledgerKeyOf(coin);
  const facts = { presale_id: presaleId, pool_id: coin.pool_id, launch_id: coin.launch_id, coin_type: coin.coin_type };
  const [holders, terms, market, insights] = await Promise.all([
    readTopHolders(db, [facts], bounds, holderPageSize(limit, context.afterRank), context.afterRank, true),
    presaleId !== null && context.terms ? context.terms(presaleId) : Promise.resolve(null),
    holderMarket(coin, context),
    insightsOf(db, coin, bounds, context),
  ]);
  const page = holders.get(coin.coin_type) ?? [];
  const rows = page.slice(0, limit);
  const accountIds = [...new Set(rows.flatMap((row) => (row.account_id === null ? [] : [row.account_id])))];
  // Consent and the wallets it covers come from one place, the primary. Either failing withholds the accounts'
  // figures (no one shares, no wallet is named) and the page of balances and ranks still answers.
  // The replica's grouping, which the balances and ranks were read by, is compared with the primary's.
  const attributable = accountIds.length > 0 && ledgerKey !== null;
  const [people, consent, shownWallets, whys] = await Promise.all([
    readPeople(db, accountIds),
    attributable
      ? optionalSource("home_holders_consent", () => (context.primary?.() ?? db).read<ConsentRow>(CONSENT_SQL, [accountIds, bounds.clockMs]), null)
      : null,
    attributable ? db.read<AccountWallet>(ACCOUNT_WALLETS_SQL, [accountIds, bounds.clockMs]) : null,
    accountIds.length ? db.read<WhyRow>(context.why ? HOLDER_WHYS_SQL : HOLDER_WHYS_PLAIN_SQL, [accountIds, presaleId, coin.coin_type, context.hiddenKinds]) : null,
  ]);
  const whyOf = new Map((whys?.rows ?? []).map((row) => [row.account_id, row]));
  const { sharing, accountWallets } = consentOf(consent?.rows ?? []);
  const walletsOf = walletsOfHolders(rows, sharing, accountWallets.rows, shownWallets?.rows ?? []);
  const ledgers = ledgerKey === null ? null : await readHolderLedgers(db, ledgerKey, coin.coin_type, walletsOf, bounds);
  const price: PortfolioPrice | null = market.price !== null && market.time !== null
    ? { usd_price: market.price, as_of_ms: Number(market.time) }
    : null;
  const fresh = isFreshPrice(price ?? undefined, context.nowMs) ? price : null;
  // A sale's supply is in its terms; another coin's is on chain.
  const supply = terms?.supply.total ?? market.supply;
  const bookOf = (row: HolderRow) => (ledgers === null || !walletsOf.has(row.who) || ledgers.unknown.has(row.who)
    ? null
    : costBasisBook({ rows: ledgers.rows.get(row.who) ?? [], truncated: false }));
  // The book's key, as each ledger statement names `asset_id`.
  const key = presaleId ?? coin.coin_type;
  const namedFrom = new Map(accountWallets.rows.map(wallet => [wallet.address, Number(wallet.named_from_ms)]));
  const sellsShown = !context.hiddenKinds.includes("trade_sell");
  const positions = rows.map((row): HomeHolderPosition => {
    const book = bookOf(row);
    const why = row.account_id === null ? null : whyOf.get(row.account_id) ?? null;
    const figures = coinBasisFigures(book, key, { balance: row.balance, decimals: coin.sale_decimals, price }, context.nowMs);
    return {
      actor: actorOf({ account_id: row.account_id, wallet: row.wallet }, people.identities),
      // A grouped row's MIN(owner) is not an account address. Require a sole holder
      // wallet and the current named-wallet association (a named row shares its portfolio).
      // Tracked pools expose only the largest balances. A second wallet could be missing.
      ...(context.holderWallet && !coin.tracked_pool_only && row.account_id && row.single_wallet && walletsOf.has(row.who)
        && accountWallets.rows.some(w => w.account_id === row.account_id && w.address === row.wallet)
        ? { holder_wallet: row.wallet } : {}),
      balance: row.balance,
      share_bps: shareBps(row.balance, supply),
      ...serviceOf(row),
      value_usd: fresh ? atomsToUsd(row.balance, coin.sale_decimals, fresh.usd_price) : null,
      why: why === null ? null : why.text,
      ...(context.why ? whyFields(why) : {}),
      ...buyFields(context, row, book ? ledgers : null, namedFrom, coin.sale_decimals),
      ...figures,
      ...boughtPartFields(context, row, book, figures, key, coin.sale_decimals),
      ...(context.exits ? coinExitFigures(sellsShown ? book : null, key) : {}),
      ...boughtFields(context, row, book, ledgers?.rows.get(row.who) ?? [], namedFrom, key),
    };
  });
  return {
    coin_type: coin.coin_type,
    presale_id: presaleId,
    decimals: coin.sale_decimals,
    price_usd: market.price,
    price_as_of_ms: market.time === null ? null : Number(market.time),
    holders: positions,
    ...continuation(page.length, limit, context.afterRank),
    ...insights,
    as_of: asOf,
  };
}
