import type { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { settledAll } from "@blast/server/lib/settled-all.ts";
import { launchPublishQuoteIdSchema, type LaunchPublishQuoteField } from "@blast/core/modules/social/contracts/launch.ts";
import { launchArguments, type LaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialCaller } from "@blast/server/modules/social/route-kit/route.ts";
import { socialInput } from "@blast/server/modules/social/route-kit/validation.ts";
import { isStaleDaoRoute } from "@blast/server/modules/social/trades/aftermath.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { dryRunVerdict, simulationBytes, type TradeChain } from "@blast/server/modules/social/trades/chain.ts";
import type { LaunchPayments } from "@blast/server/modules/social/launch/store.ts";
import { openTradeQuote, type SealedTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";

/**
 * Pay-any-coin for a launch: the creation fee (SUI) and the first buy
 * (the draft's quote coin) may each be funded by a sealed trade quote
 * (`POST /api/social/trades/quote` → `quote_id`) that the step swaps inside
 * its own transaction, through the same aggregator the trade routes use.
 * `publish_coin` takes the same quotes only to weigh the wallet in the coins
 * they spend, so a creator short of the quote coin is not refused before the
 * launch can be paid; it swaps nothing and stores nothing of them. Quotes are sealed to the account's Blast wallet, so only that wallet may
 * create a launch this way; an external wallet and the post-quantum worker
 * path keep paying directly.
 *
 * Field semantics. With a quote coin other than SUI, `fee_quote_id` swaps
 * into SUI for the creation fee and `first_buy_quote_id` into the quote coin
 * for the first buy; either or both. With a SUI quote coin both amounts are
 * SUI, and two swaps sharing pools would make the second one's dry run stale,
 * so one quote pays both: `first_buy_quote_id` when there is a first buy
 * (its minimum covers the fee plus the first buy), `fee_quote_id` only when
 * there is none. Sending both, or `fee_quote_id` beside a first buy, is
 * refused.
 */

export type LaunchPaymentQuoteIds = Readonly<{ fee: string | null; firstBuy: string | null }>;

/** The opened quotes a routed `create_launch` swaps; `firstBuy` also pays the fee when the quote coin is SUI. */
export type LaunchRouting = Readonly<{
  router: TradeRouter;
  fee: SealedTradeQuote | null;
  firstBuy: SealedTradeQuote | null;
}>;

export type LaunchRoutingDependencies = Readonly<{
  router: () => TradeRouter;
  chain: () => TradeChain;
  /** The `quote_id` sealing key (`socialTradeQuoteKey`). */
  quoteKey: () => Buffer;
  /** The caller's Blast wallet, the only sender a quote is sealed to (`blastWalletOf`). */
  blastWallet: (caller: SocialCaller) => Promise<string | null>;
  now?: () => number;
}>;

const SUI = normalizeStructTag(SUI_COIN_TYPE);

/** How far ahead of this server's clock a quote's issue time may read: another instance sealed it. */
const QUOTE_CLOCK_SKEW_MS = 5_000;

/** The optional quote ids of a publish body; null when it carries neither. Shape only: opening them is `openLaunchRouting`'s. */
export function launchPaymentQuoteIds(body: Readonly<Record<string, unknown>>): LaunchPaymentQuoteIds | null {
  const fee = socialInput(launchPublishQuoteIdSchema.optional(), body.fee_quote_id) ?? null;
  const firstBuy = socialInput(launchPublishQuoteIdSchema.optional(), body.first_buy_quote_id) ?? null;
  return fee === null && firstBuy === null ? null : { fee, firstBuy };
}

/** A refusal naming the field and why, so the client knows which quote to ask for again. */
function quoteRefusal(field: LaunchPublishQuoteField | "creator", reason: string, figures: Readonly<Record<string, string>> = {}): SocialRouteError {
  return new SocialRouteError("invalid_request", { extra: { field, reason, ...figures } });
}

type LegRule = Readonly<{ field: LaunchPublishQuoteField; outCoin: string; need: bigint }>;

function openLeg(id: string, rule: LegRule, context: Readonly<{ key: Buffer; router: TradeRouter; now: number; accountId: string; creator: string }>): SealedTradeQuote {
  const quote = openTradeQuote(context.key, id);
  if (!quote || quote.amountIn <= 0n || quote.route.amountIn !== quote.amountIn) throw quoteRefusal(rule.field, "quote_invalid");
  if (quote.accountId !== context.accountId || normalizeSuiAddress(quote.sender) !== context.creator) throw quoteRefusal(rule.field, "quote_not_yours");
  if (quote.issuedAtMs > context.now + QUOTE_CLOCK_SKEW_MS || quote.expiresAtMs <= context.now || isStaleDaoRoute(quote.route)) throw quoteRefusal(rule.field, "quote_expired");
  if (quote.blastFeeBps !== (context.router.fee?.bps ?? 0)) throw quoteRefusal(rule.field, "quote_fee_changed");
  const inCoin = normalizeStructTag(quote.inCoin);
  const outCoin = normalizeStructTag(quote.outCoin);
  if (inCoin === outCoin || outCoin !== rule.outCoin) throw quoteRefusal(rule.field, "quote_coin");
  if (quote.minOut <= 0n || quote.minOut < rule.need) {
    throw quoteRefusal(rule.field, "quote_short", { need_atoms: rule.need.toString(), min_out_atoms: quote.minOut.toString() });
  }
  return { ...quote, inCoin, outCoin };
}

/**
 * Opens and checks a `create_launch`'s quotes against the stored draft and
 * the rules the step is built with: the account's own Blast wallet as both
 * creator and quote sender, unexpired, priced at the router's current Blast
 * fee, swapping another coin into exactly the coin each leg pays, with a
 * minimum that covers that leg. Refusals are `invalid_request` with the field
 * and a reason; nothing here reads the chain.
 */
export function openLaunchRouting(input: Readonly<{
  ids: LaunchPaymentQuoteIds;
  key: Buffer;
  router: TradeRouter;
  now: number;
  accountId: string;
  /** The normalized creating wallet. */
  creator: string;
  blastWallet: string | null;
  draft: LaunchDraft;
  rules: LaunchRules;
}>): LaunchRouting {
  const { ids, draft, rules, creator } = input;
  if (input.blastWallet === null || normalizeSuiAddress(input.blastWallet) !== creator) throw quoteRefusal("creator", "blast_wallet_only");
  const quoteCoin = normalizeStructTag(draft.quote_type);
  const fee = BigInt(rules.creation_fee);
  const firstBuy = launchArguments(draft, rules).firstBuy;
  const context = { key: input.key, router: input.router, now: input.now, accountId: input.accountId, creator };
  // One SUI amount when the quote coin is SUI: the first buy's quote carries the fee too.
  const shared = quoteCoin === SUI;
  if (shared && ids.fee !== null && (ids.firstBuy !== null || firstBuy > 0n)) throw quoteRefusal("fee_quote_id", "one_quote_for_sui");
  if (ids.fee !== null && fee === 0n) throw quoteRefusal("fee_quote_id", "nothing_to_pay");
  if (ids.firstBuy !== null && firstBuy === 0n) throw quoteRefusal("first_buy_quote_id", "nothing_to_pay");
  return {
    router: input.router,
    fee: ids.fee === null ? null : openLeg(ids.fee, { field: "fee_quote_id", outCoin: SUI, need: fee }, context),
    firstBuy: ids.firstBuy === null ? null
      : openLeg(ids.firstBuy, { field: "first_buy_quote_id", outCoin: quoteCoin, need: shared ? fee + firstBuy : firstBuy }, context),
  };
}

export type LaunchSpendNeed = Readonly<{ coinType: string; amount: bigint; code: "insufficient_gas" | "insufficient_first_buy"; routed: boolean }>;

/**
 * What the launch spends from the creating wallet, in the order it is
 * checked: the creation fee, then the first buy. A routed leg spends its
 * quote's input instead of the coin it pays. Each amount is cumulative over
 * the legs before it in the same coin, so a wallet paying both from one coin
 * is weighed for both, and the leg that tips it over names the refusal.
 */
export function launchSpendNeeds(draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null): readonly LaunchSpendNeed[] {
  const quoteCoin = normalizeStructTag(draft.quote_type);
  const fee = BigInt(rules.creation_fee);
  const firstBuy = launchArguments(draft, rules).firstBuy;
  const legs: LaunchSpendNeed[] = [];
  if (routing?.fee) legs.push({ coinType: routing.fee.inCoin, amount: routing.fee.amountIn, code: "insufficient_gas", routed: true });
  // A SUI quote coin's single quote pays the fee from its output: nothing of the fee is spent directly.
  else if (!(quoteCoin === SUI && routing?.firstBuy)) legs.push({ coinType: SUI, amount: fee, code: "insufficient_gas", routed: false });
  if (firstBuy > 0n) {
    legs.push(routing?.firstBuy
      ? { coinType: routing.firstBuy.inCoin, amount: routing.firstBuy.amountIn, code: "insufficient_first_buy", routed: true }
      : { coinType: quoteCoin, amount: firstBuy, code: "insufficient_first_buy", routed: false });
  }
  const spent = new Map<string, bigint>();
  return legs.map((leg) => {
    const amount = (spent.get(leg.coinType) ?? 0n) + leg.amount;
    spent.set(leg.coinType, amount);
    return { ...leg, amount };
  });
}

/**
 * The part of the creation fee the wallet pays in SUI itself: none when a
 * quote pays it (its own quote, or a SUI quote coin's single quote).
 */
export function launchDirectCreationFee(draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null): bigint {
  const covered = routing?.fee || (normalizeStructTag(draft.quote_type) === SUI && routing?.firstBuy);
  return covered ? 0n : BigInt(rules.creation_fee);
}

/** The SUI the launch itself spends from the wallet: direct SUI plus any routed leg whose input is SUI. */
export function launchSpendSui(draft: LaunchDraft, rules: LaunchRules, routing: LaunchRouting | null): bigint {
  // Amounts are cumulative per coin, so SUI's last need is all of it.
  return launchSpendNeeds(draft, rules, routing).filter((need) => need.coinType === SUI).at(-1)?.amount ?? 0n;
}

/** The input coins a routed launch swaps from. */
export function routedCoins(routing: LaunchRouting | null): ReadonlySet<string> {
  return new Set([routing?.fee?.inCoin, routing?.firstBuy?.inCoin].filter((coin): coin is string => coin !== undefined));
}

/** What a routed launch spends, as its stored plan remembers it. */
export function routedPayments({ fee, firstBuy }: LaunchRouting): LaunchPayments {
  const payment = (quote: SealedTradeQuote | null) => quote && { coin: quote.inCoin, atoms: String(quote.amountIn) };
  return [payment(fee), payment(firstBuy)];
}

/** How much dearer than the request's own quotes a stored plan may be: what the site lets a price move after the review (`REVIEWED_DRIFT_BPS`). */
const STORED_DRIFT_BPS = 300n;

/** Whether `stored` spends the coins `asked` does, and no more of them than the drift allows. */
export function paysAsAsked(stored: LaunchPayments, asked: LaunchPayments): boolean {
  return stored.every((payment, leg) => {
    const quote = asked[leg] ?? null;
    if (!payment || !quote) return payment === quote;
    return payment.coin === quote.coin && BigInt(payment.atoms) * 10_000n <= BigInt(quote.atoms) * (10_000n + STORED_DRIFT_BPS);
  });
}

/** Whether a quote swaps the wallet's own SUI, which the server never routes below `SUI_FEE_RESERVE_ATOMS`. */
export function routesSui(routing: LaunchRouting | null): boolean {
  return routedCoins(routing).has(SUI);
}

/**
 * Refuses a step whose quotes expired while it was built and sponsored, the
 * last check before the plan is stored, so no plan is saved on a quote
 * already past its time.
 */
export function assertRoutingCurrent(routing: LaunchRouting, now: number): void {
  for (const [field, quote] of [["fee_quote_id", routing.fee], ["first_buy_quote_id", routing.firstBuy]] as const) {
    if (quote && quote.expiresAtMs <= now) throw quoteRefusal(field, "quote_expired");
  }
}

/** The earliest expiry among the step's quotes: after it, an unsubmitted plan built on them may be replaced. */
export function routingExpiresAtMs(routing: LaunchRouting): number {
  return Math.min(...[routing.fee, routing.firstBuy].flatMap((quote) => quote ? [quote.expiresAtMs] : []));
}

/**
 * Dry-runs the whole built `create_launch` from the creator (the fullnode's
 * mocked gas coin, as every trade dry run here) and refuses anything but a
 * pass with `dry_run_failed` and the verdict's reason, before a plan is saved
 * or sponsored.
 */
export async function assertRoutedLaunchRuns(chain: TradeChain, transaction: Transaction, routing: LaunchRouting, creator: string, signal?: AbortSignal): Promise<void> {
  const quote = (routing.firstBuy ?? routing.fee)!;
  const [kind, price] = await settledAll([
    transaction.build({ client: chain.client, onlyTransactionKind: true }),
    chain.referenceGasPrice(signal),
  ]);
  const bytes = simulationBytes({ kind, sender: creator, gasOwner: creator, price });
  const result = await chain.simulate(bytes, signal);
  const verdict = dryRunVerdict(result, { sender: creator, outCoin: quote.outCoin, aggregatorPackage: quote.route.aggregatorPackage }, bytes);
  if (verdict.status !== "passed") throw new SocialRouteError("dry_run_failed", { extra: { reason: verdict.failure, ...abortDetail(result) } });
}

/**
 * Where the dry run aborted, when it was a Move abort: the module, function
 * and code (`abort_module`, `abort_function`, `abort_code`), plus the
 * constant's name when the package publishes clever errors. Nothing else of
 * the node's answer reaches the body.
 */
function abortDetail(result: Awaited<ReturnType<TradeChain["simulate"]>>): Readonly<Record<string, string>> {
  const transaction = result.$kind === "Transaction" ? result.Transaction : result.FailedTransaction;
  const error = transaction?.effects?.status.error;
  if (error?.$kind !== "MoveAbort") return error?.$kind ? { error_kind: error.$kind } : {};
  const { abortCode, location, cleverError } = error.MoveAbort;
  return {
    abort_code: abortCode,
    ...(location?.module ? { abort_module: location.module } : {}),
    ...(location?.functionName ? { abort_function: location.functionName } : {}),
    ...(cleverError?.constantName ? { abort_constant: cleverError.constantName } : {}),
  };
}
