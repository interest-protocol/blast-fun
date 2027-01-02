import { isValidStructTag, normalizeStructTag } from "@mysten/sui/utils";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

export { SOCIAL_TRADE_DEFAULT_SLIPPAGE_BPS, SOCIAL_TRADE_MIN_SLIPPAGE_BPS, SOCIAL_TRADE_MAX_SLIPPAGE_BPS } from "./trade-slippage.ts";

// What a page needs of `trades.ts` without building its checks: names, paths, limits and plain figures.

/** `POST /api/social/trades/quote`: what a trade would get, and, signed in, an executable quote. */
export const SOCIAL_TRADE_QUOTE_ROUTE = "POST /api/social/trades/quote";
export const SOCIAL_TRADE_QUOTE_PATH = "/api/social/trades/quote";
/** Minimum wait before retrying overloaded quote work. */
export const SOCIAL_TRADE_QUOTE_BUSY_RETRY_SECONDS = 5;
/** Quotes one API process runs at once (the private quote lane's running slots); as many more may wait. */
export const SOCIAL_TRADE_QUOTE_WORKERS = 2;

/** `buy` spends USDC or SUI on a coin; `sell` turns a coin into USDC or SUI. Logged as `trade_buy` / `trade_sell`. */
export const SOCIAL_TRADE_SIDES = ["buy", "sell"] as const;
export type SocialTradeSide = (typeof SOCIAL_TRADE_SIDES)[number];

/** How long a `quote_id` can be executed after it is issued. */
export const SOCIAL_TRADE_QUOTE_TTL_MS = 20_000;
/** The largest u64, the most atoms any amount can be. */
export const SOCIAL_TRADE_ATOMS_MAX = 18_446_744_073_709_551_615n;

/**
 * The venues the in-app trade reaches: a Blast sale migrated to Cetus or
 * Bluefin, routed by the Cetus aggregator, or through the Aftermath DAO-pool
 * vendor (contracts ADR 0104), whose coin trades only in its Aftermath
 * DAO-fee pool. The aggregator does not route that pool, so the trade path
 * calls the pool's wrapper directly (`trades/aftermath.ts`), with USDC or SUI
 * that is not the pool's own quote coin converted through the aggregator; the
 * quote, dry run, Blast's fee, slippage, sponsorship and receipt are the same
 * as on Cetus and Bluefin.
 */
export const SOCIAL_TRADE_VENUES = ["cetus", "bluefin", "aftermath"] as const;
/** Whether a sale migrated to `venue` (as `chain_read_v1.presales.venue` names it) trades in the app. */
export function tradesInApp(venue: string | null | undefined): boolean {
  return SOCIAL_TRADE_VENUES.some((ours) => ours === venue?.toLowerCase());
}

/**
 * Why no quote exists, as a published code. A quote with a reason carries no
 * numbers at all (`amount_out`, `min_out`, impact and fee are null and the
 * route is empty):
 *
 * - `not_tradable`: a coin is not USDC, SUI or the coin of a Blast sale that
 *   has migrated (trading); blast-infra does not track it.
 * - `no_pool`: the aggregator finds no pool path between the two coins, or
 *   not enough liquidity for the amount.
 * - `pool_unavailable`: the aggregator could not be asked (unreachable,
 *   refusing, or an answer this service cannot use).
 * - `dry_run_failed`: the route did not execute in its dry run on Sui.
 */
export const SOCIAL_TRADE_UNAVAILABLE_REASONS = [
  "not_tradable",
  "no_pool",
  "pool_unavailable",
  "dry_run_failed",
] as const;
export type SocialTradeUnavailableReason =
  (typeof SOCIAL_TRADE_UNAVAILABLE_REASONS)[number];

/**
 * Why a priced quote is not offered (no `quote_id`), as a published code. The
 * numbers are the aggregator's route and are shown; they are not executable:
 *
 * - `sign_in`: the caller is signed out (the gate's `KSTL is $0.002100` state).
 * - `account_required`: signed in without a Blast Account.
 * - `blast_wallet_missing`: the account's Blast wallet does not exist yet.
 * - `insufficient_balance`: the Blast wallet holds less of `in_coin` than
 *   `amount_in`, or lacks native SUI for a wallet-paid gas budget. `balance_failure` identifies the check.
 */
export const SOCIAL_TRADE_OFFER_REFUSALS = [
  "sign_in",
  "account_required",
  "blast_wallet_missing",
  "insufficient_balance",
] as const;
export type SocialTradeOfferRefusal =
  (typeof SOCIAL_TRADE_OFFER_REFUSALS)[number];

/**
 * Why a priced quote shows no price impact, as a published code (OA-29). The
 * aggregator has no market price for a new Blast sale coin, so its impact is
 * measured by a second dry run of the same route at a reference size; when
 * that cannot happen the impact is null and says why, and nothing is guessed:
 *
 * - `no_dry_run`: the quote was not dry-run (signed out, no account or Blast
 *   wallet, or the wallet is short of the input), so there is no reference.
 * - `too_small`: the trade is too small to measure: a reference above
 *   rounding (100,000 atoms in and expected out) would be more than a tenth of
 *   it, or would leave a leg of its route empty.
 * - `reference_failed`: the reference dry run did not execute (an abort, the
 *   fullnode), or either dry run's output could not be read.
 */
export const SOCIAL_TRADE_IMPACT_UNAVAILABLE = [
  "no_dry_run",
  "too_small",
  "reference_failed",
] as const;
export type SocialTradeImpactUnavailable =
  (typeof SOCIAL_TRADE_IMPACT_UNAVAILABLE)[number];

/** The fee estimate and the SUI budget required to prepare wallet-paid bytes. */
export type TradeFeeRequired = Readonly<{
  status: "fee_required";
  feeMist: string;
  requiredMist?: string;
  payable?: boolean;
  message?: string;
}>;

export const TRADE_MIN_GAS_BUDGET_MIST = 2_000_000n;

/** The wallet must fund the whole gas budget, even when the eventual fee is smaller. */
export function walletTradeGasBudget(gas: bigint): bigint {
  const padded = (gas * 6n + 4n) / 5n;
  return padded < TRADE_MIN_GAS_BUDGET_MIST
    ? TRADE_MIN_GAS_BUDGET_MIST
    : padded;
}

/** The most the wallet can pay for it: the whole gas budget, in MIST. */
export const tradeMaxFee = ({ feeMist, requiredMist }: TradeFeeRequired): string =>
  requiredMist ?? walletTradeGasBudget(BigInt(feeMist)).toString();

/** The coin types every quote may use besides the coins of trading Blast sales. */
export const SOCIAL_TRADE_BASE_COINS = Object.freeze({
  sui: SUI_COIN_TYPE,
  usdc: USDC_COIN_TYPE,
});

/**
 * `POST /api/social/trades` (R3-31): builds the trade a quote offered, for the
 * caller's Blast wallet to sign. Account required, bucket `social_intent`,
 * `private, no-store`. The closed body is the quote's own numbers, which must
 * match it exactly (the client cannot widen its slippage), and the client's
 * key for this trade; `accept_fee: true` asks for a trade the wallet pays the
 * fee of when Blast will not sponsor it, and `max_fee_mist` is the most it may
 * cost: a trade that needs a higher budget is asked about again.
 *
 * - 201: built now (`status: "built"`, the bytes to sign) or refused now
 *   (`status: "failed"` with its code; nothing was built or sent);
 * - 200: this key was already answered: the first answer, never a second build;
 * - 409 `trade_conflict`: this key was used for another quote;
 * - 409 `sponsorship_unavailable` with `fee_mist`: Blast sponsorship is
 *   unavailable, or the fee is above `max_fee_mist`; send again with
 *   `accept_fee: true` and `required_mist` as `max_fee_mist` to pay it from the
 *   wallet's SUI. Nothing is recorded.
 *
 * Refusals that record a failed trade answer 201 with `status: "failed"` and
 * `failure_code` one of `quote_expired`, `price_moved`, `insufficient_balance`
 * and `pool_unavailable`; the trade is logged (R3-27) as failed with it.
 */
export const SOCIAL_TRADE_ROUTE = "POST /api/social/trades";
export const SOCIAL_TRADES_PATH = "/api/social/trades";

/**
 * `POST /api/social/trades/{trade_id}/settle` (R3-31): settles a built trade
 * from the chain by its digest. Account required (the trade's own), bucket
 * `social_transfer`, `private, no-store`. 200 with the trade: `confirmed`
 * with what filled, `failed` with `execution_failed` (it aborted on Sui) or
 * `expired` (it did not run, and the chain proves that it never will), or
 * still `built` while that is not known (ask again shortly).
 */
export const SOCIAL_TRADE_SETTLE_ROUTE =
  "POST /api/social/trades/{trade_id}/settle";

export function socialTradeSettlePath(tradeId: string): string {
  return `/api/social/trades/${encodeURIComponent(tradeId)}/settle`;
}

/** Why a trade ended without filling, as a published code. */
export const SOCIAL_TRADE_FAILURES = [
  "quote_expired",
  "price_moved",
  "insufficient_balance",
  "pool_unavailable",
  "execution_failed",
  "expired",
] as const;
export type SocialTradeFailure = (typeof SOCIAL_TRADE_FAILURES)[number];

export const SOCIAL_TRADE_STATUSES = ["built", "confirmed", "failed"] as const;
export type SocialTradeStatus = (typeof SOCIAL_TRADE_STATUSES)[number];

/**
 * `GET /api/social/trades/coins` (R3-33): the coins a trade can name — the
 * coin of every sale that has migrated to its pool (the product's
 * "trading", `SHOWN_PRESALES` with `lifecycle = 'migrated'`), and on a
 * search's first page the curated ecosystem coins it names (`listedCoins`,
 * at most half the page); the quote route accepts both. The coins sheet's picker
 * lists them under "More coins" (the coins the viewer holds come from the
 * wallet read). Public and the same for every caller (CDN-cached, no
 * account), bucket `social_read_trade_coins`.
 *
 * Query: `q` (1 to 512 characters, a leading `$` ignored) keeps the coins
 * whose ticker or name contains it, case-insensitively; queries starting with
 * `0x` also match coin types. A complete canonical type resolves quote-eligible
 * base and indexed wallet coins as well. `limit` 1 to 50
 * (default 50); `cursor` continues a page. Ordered by ticker, then sale id
 * (keyset). With `include_launch=1`, the first page can include Blast curve
 * suggestions by name and ticker if there is room after reserving a sale slot.
 * The cursor continues sales. `sort=volume` beside it answers a text search as
 * one ranked page of ecosystem coins, launches and sales, with no next page:
 * launches by dollars traded in 24 hours, real coins above their copies.
 * An exact type can resolve its launch or presale
 * page at any lifecycle; beside `sort=volume`, one that names no coin answers
 * the coins whose type starts with it. Refusals: `400 invalid_parameter` naming the bad parameter.
 */
export const SOCIAL_TRADE_COINS_ROUTE = "GET /api/social/trades/coins";
export const SOCIAL_TRADE_COINS_PATH = "/api/social/trades/coins";
export const SOCIAL_TRADE_COINS_MAX_LIMIT = 50;
export const SOCIAL_TRADE_COINS_MAX_QUERY = 512;

/**
 * Canonical SDK tags when complete, else lowercase text. A package address that a `:` ends is complete, so it is
 * written in full (`0x2::su` is `0x000…02::su`); one still being typed stays as typed, zeros included.
 */
export function normalizeTradeCoinQuery(text: string): string {
  const query = text.trim().replace(/^\$/, "").trim();
  return isValidStructTag(query)
    ? normalizeStructTag(query)
    : query.toLowerCase().replace(/^0x([0-9a-f]{1,64})(?=:)/, (_, digits: string) => `0x${digits.padStart(64, "0")}`);
}

/** Whether `coinType` starts with a normalized query of `0x` and two more characters at least; its leading zeros may be left out. */
export function coinTypeStartsWith(coinType: string, query: string): boolean {
  const type = coinType.toLowerCase();
  const text = query.toLowerCase();
  return text.length >= 4 && text.startsWith("0x") && (type.startsWith(text) || type.replace(/^0x0+/, "0x").startsWith(text));
}

/** `GET /api/social/trades/coins` with its query, for a client. */
export function socialTradeCoinsPath(
  query: Readonly<{
    q?: string | null;
    cursor?: string | null;
    limit?: number;
    includeLaunch?: boolean;
    sort?: "volume";
  }> = {},
): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.includeLaunch) params.set("include_launch", "1");
  if (query.sort) params.set("sort", query.sort);
  const text = params.toString();
  return text ? `${SOCIAL_TRADE_COINS_PATH}?${text}` : SOCIAL_TRADE_COINS_PATH;
}

export function hasOneQuoteAmount(body: {
  amount_in?: string;
  amount_out?: string;
}): boolean {
  return (body.amount_in === undefined) !== (body.amount_out === undefined);
}

export function tradeSideMatchesCoins(body: {
  in_coin: string;
  out_coin: string;
  side: SocialTradeSide;
}): boolean {
  const isBase = (coin: string) =>
    coin === SOCIAL_TRADE_BASE_COINS.sui ||
    coin === SOCIAL_TRADE_BASE_COINS.usdc;
  return (
    body.in_coin !== body.out_coin &&
    !(isBase(body.in_coin) && !isBase(body.out_coin) && body.side !== "buy") &&
    !(!isBase(body.in_coin) && isBase(body.out_coin) && body.side !== "sell")
  );
}
