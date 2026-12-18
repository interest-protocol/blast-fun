/*
 * The server's refusals of a routed launch step, as words with figures. Only refusals the
 * pay-any-coin fields add are read here; every other refusal keeps `refusalMessage`'s words.
 */
import { z } from "zod";

import { LAUNCH_PUBLISH_QUOTE_FIELDS } from "@blast/core/web/contracts/launch.ts";
import { PublicError } from "#web/lib/errors.ts";

import { amountWithSymbol, sameCoinType } from "../coins/pay-route";
import { legLabel, routedLegText, type LaunchPayPlan, type PayCoin, type RoutedLeg } from "./launch-pay-plan";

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
  constructor(message: string, code = "price_moved") {
    super(message, { code });
    this.name = "LaunchReviewAgain";
  }
}

/** The creator no longer holds the launch ticket (`not_owned`): the launch may already exist. */
export class LaunchMayExist extends PublicError {
  constructor(message: string) {
    super(message, { code: "invalid_request", reason: "not_owned" });
    this.name = "LaunchMayExist";
  }
}

/** Whether a refusal is the server's expired-quote one: answered by one silent re-quote. */
export function quoteExpired(code: string, error: Readonly<Record<string, unknown>>): boolean {
  return code === "invalid_request" && error.reason === "quote_expired";
}

const REVIEW_AGAIN = "Review again to continue. Nothing was sent.";

function legOf(plan: LaunchPayPlan, field: unknown): RoutedLeg | null {
  return plan.routes.find((route) => route.field === field) ?? (plan.routes.length === 1 ? plan.routes[0]! : null);
}

/** The swap a refusal names, in words: `fee swap (4.10 USDC → 2 SUI)`. */
const swapWords = (route: RoutedLeg | null) => route ? `${legLabel(route.leg)} swap (${routedLegText(route)})` : "swap";
const amountOf = (value: bigint, coin: PayCoin) => amountWithSymbol(value, coin.decimals, coin.symbol);

/** The words for a payment the route had to pay directly: `2 SUI`. */
const directWords = (route: RoutedLeg | null) => route ? `the ${legLabel(route.leg)} (${amountOf(route.need, route.lands)})` : "this payment";

/**
 * The error for a refusal of a routed step, or null when the refusal is not one of the routed
 * ones. `coins` names a payment coin no route of the plan spends.
 */
export function routedRefusal(code: string, error: Readonly<Record<string, unknown>>, plan: LaunchPayPlan, coins: readonly PayCoin[] = []): PublicError | null {
  if (code === "invalid_request") {
    const parsed = routedInvalidSchema.safeParse(error);
    if (!parsed.success) return null;
    const { reason } = parsed.data;
    const route = legOf(plan, parsed.data.field);
    const review = (words: string) => new LaunchReviewAgain(`${words} ${REVIEW_AGAIN}`, reason === "quote_expired" ? "quote_expired" : "invalid_request");
    switch (reason) {
      case "not_owned":
        return new LaunchMayExist("Your coin may already be launched: this wallet no longer holds its launch ticket. Checking launch progress. Nothing was sent.");
      case "blast_wallet_only":
        return new PublicError(`Only your Blast wallet can pay ${directWords(route)} from another coin. Nothing was sent.`, { code, reason });
      case "one_quote_for_sui":
        return review(`A SUI launch pays its fee and first buy with one swap${route ? ` (${routedLegText(route)})` : ""}.`);
      case "nothing_to_pay":
        return review(`There’s no ${route ? legLabel(route.leg) : "payment"} left for the ${swapWords(route)} to pay.`);
      case "quote_invalid":
        return review(`Blast couldn’t read the ${swapWords(route)} quote.`);
      case "quote_not_yours":
        return review(`The ${swapWords(route)} quote belongs to another wallet.`);
      case "quote_expired":
        return review(`The ${swapWords(route)} quote expired.`);
      case "quote_fee_changed":
        return review(`Blast’s swap fee changed since the ${swapWords(route)} quote.`);
      case "quote_coin":
        return review(`The ${swapWords(route)} quote swaps into the wrong coin${route ? `; it must land ${amountOf(route.need, route.lands)}` : ""}.`);
      case "quote_short": {
        const { need_atoms: need, min_out_atoms: minOut } = parsed.data;
        if (!route || need === undefined || minOut === undefined) return review(`The ${swapWords(route)} quote lands too little.`);
        return review(`The ${legLabel(route.leg)} swap lands at least ${amountOf(BigInt(minOut), route.lands)}; it needs ${amountOf(BigInt(need), route.lands)}.`);
      }
      case "plan_already_built":
        return new PublicError(`This step was already prepared to pay ${directWords(route)} from your wallet directly. Add funds to pay it directly. Nothing was sent.`, { code, reason });
      case "wallet_fee_needs_digest":
        return new PublicError(`Creator fees that go to an X account need ${directWords(route)} paid directly. Add funds to continue. Nothing was sent.`, { code, reason });
    }
  }
  if (code === "insufficient_gas" || code === "insufficient_first_buy") {
    const parsed = routedShortfallSchema.safeParse(error);
    if (!parsed.success) return null;
    const { payment_coin: paymentCoin, required_atoms: required, available_atoms: available } = parsed.data;
    const route = plan.routes.find((candidate) => sameCoinType(candidate.pay.coinType, paymentCoin))
      ?? plan.routes.find((candidate) => (code === "insufficient_gas") === (candidate.leg !== "first_buy")) ?? null;
    const coin = route && sameCoinType(route.pay.coinType, paymentCoin) ? route.pay : coins.find((candidate) => sameCoinType(candidate.coinType, paymentCoin)) ?? null;
    const label = code === "insufficient_gas" ? "fee" : "first buy";
    // A coin the plan does not name keeps its exact atoms: the figures stay, without a ticker to guess.
    const figure = (value: string) => coin ? amountOf(BigInt(value), coin) : `${value} base units of ${paymentCoin}`;
    const held = available == null ? `your ${coin?.symbol ?? "balance"} couldn’t be read` : `your wallet has ${figure(available)}`;
    return new PublicError(`The ${label} swap needs ${figure(required)}; ${held}. Nothing was sent.`, { code });
  }
  return null;
}

/** `dry_run_failed`'s abort, in words: ` (pool::swap aborted with 3)`; empty without one. */
export function dryRunDetail(error: Readonly<Record<string, unknown>>): string {
  const parsed = dryRunAbortSchema.safeParse(error);
  if (!parsed.success || parsed.data.abort_code === undefined) return "";
  const where = [parsed.data.abort_module, parsed.data.abort_function].filter(Boolean).join("::");
  return ` (${where ? `${where} ` : ""}aborted with code ${parsed.data.abort_code})`;
}
