/*
 * The server's refusals of a routed launch step, as words with figures. Only refusals the
 * pay-any-coin fields add are read here; every other refusal keeps `refusalMessage`'s words.
 */
import { z } from "@blast/core/lib/zod.ts";

import { LAUNCH_PUBLISH_QUOTE_FIELDS, launchPostQuantumTermsSchema, type LaunchPostQuantumTerms } from "@blast/core/web/contracts/launch.ts";
import { PublicError, type ErrorDiagnostic } from "#web/lib/errors.ts";

import { amountWithSymbol, sameCoinType } from "../coins/pay-route";
import { legLabel, routedLegText, type LaunchPayPlan, type PayCoin, type RoutedLeg } from "./launch-pay-plan";
import { parseSocialResponse } from "#web/components/social/social-api.ts";

const atoms = z.string().regex(/^(0|[1-9]\d{0,38})$/);

/** `invalid_request`'s pay-any-coin extras: which field, and why. */
export const routedInvalidSchema = z.object({
  field: z.enum([...LAUNCH_PUBLISH_QUOTE_FIELDS, "creator", "coin"]).optional(),
  reason: z.enum([
    "blast_wallet_only", "one_quote_for_sui", "nothing_to_pay", "quote_invalid", "quote_not_yours", "quote_expired",
    "quote_fee_changed", "quote_coin", "quote_short", "plan_already_built", "wallet_fee_needs_digest", "not_owned",
  ]),
  need_atoms: atoms.optional(),
  min_out_atoms: atoms.optional(),
});

/** A routed payment the wallet cannot fund: the coin its quote spends and both figures in that coin. */
export const routedShortfallSchema = z.object({
  payment_coin: z.string().min(1),
  required_atoms: atoms,
  available_atoms: atoms.nullable().optional(),
});

/** `dry_run_failed`'s abort detail, when the dry run hit a Move abort. */
export const dryRunAbortSchema = z.object({
  abort_code: z.string().max(64).optional(),
  abort_module: z.string().max(128).optional(),
  abort_function: z.string().max(128).optional(),
});

/**
 * A press stopped because it moved off what the person reviewed: the figures to review again,
 * then the same step resumes. Nothing was sent.
 */
export class LaunchReviewAgain extends PublicError {
  constructor(message: string, diagnostic: ErrorDiagnostic = { code: "price_moved" }) {
    super(message, diagnostic);
    this.name = "LaunchReviewAgain";
  }
}

/** The launch costs something else than the page showed, mostly because the admin website changed a price; `postQuantum` carries that coin's new terms. */
export class LaunchPriceChanged extends LaunchReviewAgain {
  readonly postQuantum: LaunchPostQuantumTerms | undefined;
  constructor(terms?: unknown, requestId?: string) {
    super(`The launch cost changed. ${REVIEW_AGAIN}`, { code: "price_changed", ...(requestId ? { requestId } : {}) });
    this.name = "LaunchPriceChanged";
    this.postQuantum = parseSocialResponse(launchPostQuantumTermsSchema, terms)?.data;
  }
}

/** The creator no longer holds the launch ticket (`not_owned`): the launch may already exist. */
export class LaunchMayExist extends PublicError {
  constructor(message: string, requestId?: string) {
    super(message, { code: "invalid_request", reason: "not_owned", ...(requestId ? { requestId } : {}) });
    this.name = "LaunchMayExist";
  }
}

/** Whether a refusal is the server's expired-quote one: answered by one silent re-quote. */
export function quoteExpired(code: string, error: Readonly<Record<string, unknown>>): boolean {
  return code === "invalid_request" && error.reason === "quote_expired";
}

const REVIEW_AGAIN = "Review again to continue. Nothing was sent.";
/** The abort shape `diagnosticMessage` shows on the code line. */
const DRY_RUN_REASON = /^\w{1,64}::\w{1,64}::\d{1,20}$/;

function legOf(plan: LaunchPayPlan, field: unknown): RoutedLeg | null {
  return plan.routes.find((route) => route.field === field) ?? (plan.routes.length === 1 ? plan.routes[0]! : null);
}

/** The swap a refusal names, in words: `fee swap (4.10 USDC → 2 SUI)`. */
const swapWords = (route: RoutedLeg | null) => route ? `${legLabel(route.leg)} swap (${routedLegText(route)})` : "swap";
const amountOf = (value: bigint, coin: PayCoin) => amountWithSymbol(value, coin.decimals, coin.symbol);

/** The words for a payment the route had to pay directly: `2 SUI`. */
const directWords = (route: RoutedLeg | null) => route ? `the ${legLabel(route.leg)} (${amountOf(route.need, route.lands)})` : "this payment";

type RoutedInvalid = z.infer<typeof routedInvalidSchema>;

/** ` (4.10 USDC → 2 SUI)` for a known swap, else nothing. */
const swapFigures = (route: RoutedLeg | null) => (route ? ` (${routedLegText(route)})` : "");
const paymentWords = (route: RoutedLeg | null) => (route ? legLabel(route.leg) : "payment");
const landsWords = (route: RoutedLeg | null) => (route ? `; it must land ${amountOf(route.need, route.lands)}` : "");

function quoteShortWords(route: RoutedLeg | null, data: RoutedInvalid): string {
  if (!route || data.need_atoms === undefined || data.min_out_atoms === undefined) return `The ${swapWords(route)} quote lands too little.`;
  return `The ${legLabel(route.leg)} swap lands at least ${amountOf(BigInt(data.min_out_atoms), route.lands)}; it needs ${amountOf(BigInt(data.need_atoms), route.lands)}.`;
}

/** The words of each review-again reason: the person reviews new figures, then the step resumes. */
const REVIEW_WORDS: Readonly<Record<string, (route: RoutedLeg | null, data: RoutedInvalid) => string>> = {
  one_quote_for_sui: (route) => `A SUI launch pays its fee and first buy with one swap${swapFigures(route)}.`,
  nothing_to_pay: (route) => `There’s no ${paymentWords(route)} left for the ${swapWords(route)} to pay.`,
  quote_invalid: (route) => `Blast couldn’t read the ${swapWords(route)} quote.`,
  quote_not_yours: (route) => `The ${swapWords(route)} quote belongs to another wallet.`,
  quote_expired: (route) => `The ${swapWords(route)} quote expired.`,
  quote_fee_changed: (route) => `Blast’s swap fee changed since the ${swapWords(route)} quote.`,
  quote_coin: (route) => `The ${swapWords(route)} quote swaps into the wrong coin${landsWords(route)}.`,
  quote_short: quoteShortWords,
};

function routedInvalid(error: Readonly<Record<string, unknown>>, plan: LaunchPayPlan, requestId?: string): PublicError | null {
  const parsed = routedInvalidSchema.safeParse(error);
  if (!parsed.success) return null;
  const { reason } = parsed.data;
  const route = legOf(plan, parsed.data.field);
  const code = "invalid_request";
  const diagnostic = { code, reason, ...(requestId ? { requestId } : {}) };
  const review = REVIEW_WORDS[reason];
  if (review) return new LaunchReviewAgain(`${review(route, parsed.data)} ${REVIEW_AGAIN}`, { ...diagnostic, code: reason === "quote_expired" ? "quote_expired" : code });
  switch (reason) {
    case "not_owned":
      return new LaunchMayExist("Your coin may already be launched from an earlier attempt. Checking launch progress. Nothing was sent.", requestId);
    case "blast_wallet_only":
      return new PublicError(`Only your Blast wallet can pay ${directWords(route)} from another coin. Nothing was sent.`, diagnostic);
    case "plan_already_built":
      return new PublicError(`This launch was already prepared to pay ${directWords(route)} another way. Add funds to pay it directly, or try again later. Nothing was sent.`, diagnostic);
    default:
      return new PublicError(`Creator fees that go to an X account need ${directWords(route)} paid directly. Add funds to continue. Nothing was sent.`, diagnostic);
  }
}

function routedShortfall(code: "insufficient_gas" | "insufficient_first_buy", error: Readonly<Record<string, unknown>>, plan: LaunchPayPlan, coins: readonly PayCoin[], requestId?: string): PublicError | null {
  const parsed = routedShortfallSchema.safeParse(error);
  if (!parsed.success) return null;
  const { payment_coin: paymentCoin, required_atoms: required, available_atoms: available } = parsed.data;
  const fee = code === "insufficient_gas";
  const spends = plan.routes.find((candidate) => sameCoinType(candidate.pay.coinType, paymentCoin));
  const coin = spends?.pay ?? coins.find((candidate) => sameCoinType(candidate.coinType, paymentCoin)) ?? null;
  const label = fee ? "fee" : "first buy";
  const diagnostic = { code, ...(requestId ? { requestId } : {}) };
  // A coin the plan does not name has no known decimals, so no figure is guessed for it.
  if (!coin) return new PublicError(`Your wallet holds too little of the coin that pays the ${label} swap. Nothing was sent.`, diagnostic);
  const held = available == null ? `your ${coin.symbol} couldn’t be read` : `your wallet has ${amountOf(BigInt(available), coin)}`;
  return new PublicError(`The ${label} swap needs ${amountOf(BigInt(required), coin)}; ${held}. Nothing was sent.`, diagnostic);
}

/**
 * The error for a refusal of a routed step, or null when the refusal is not one of the routed
 * ones. `coins` names a payment coin no route of the plan spends.
 */
export function routedRefusal(code: string, error: Readonly<Record<string, unknown>>, plan: LaunchPayPlan, coins: readonly PayCoin[] = [], requestId?: string): PublicError | null {
  if (code === "invalid_request") return routedInvalid(error, plan, requestId);
  if (code === "insufficient_gas" || code === "insufficient_first_buy") return routedShortfall(code, error, plan, coins, requestId);
  return null;
}

/** `dry_run_failed`'s Move abort for the code line, `pool::swap::3`, or undefined without a whole one. */
export function dryRunReason(error: Readonly<Record<string, unknown>>): string | undefined {
  const parsed = dryRunAbortSchema.safeParse(error);
  if (!parsed.success) return undefined;
  const { abort_module: module, abort_function: fn, abort_code: code } = parsed.data;
  const reason = module && fn && code !== undefined ? `${module}::${fn}::${code}` : null;
  return reason && DRY_RUN_REASON.test(reason) ? reason : undefined;
}
