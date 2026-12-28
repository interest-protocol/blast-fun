import type { AppWaitingTerms } from "@blast/core/modules/social/contracts/app-perps-orders.ts";

import { decimalText, usdAtoms, usdText } from "../../amounts.ts";
import type { LimitOpenPlan, LimitTerms, PlanMarket, PlanRefusal } from "./waiting-plans.ts";

/** Between the app's text and the whole numbers of `waiting-plans.ts`. */

const BILLIONTHS = 9;
const CENT = 10_000n;

/** A price in billionths from the text a person typed, or null when it isn't one above zero. */
export function priceFrom(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(text);
  const price = match ? BigInt(match[1]! + (match[2] ?? "").padEnd(BILLIONTHS, "0")) : 0n;
  return price > 0n ? price : null;
}
export const billionthsText = (value: bigint) => decimalText(value, BILLIONTHS);

/** Money that a person may take out: "0.00" is a choice here. */
export const takeOutFrom = (text: string): bigint | null => (/^0+(?:\.0{1,2})?$/.test(text) ? 0n : usdAtoms(text));

/** A fee to the cent, against the person: a cost is rounded up, and money back down. */
function feeText(atoms: bigint): string {
  if (atoms > 0n) return usdText(((atoms + CENT - 1n) / CENT) * CENT);
  const text = usdText(-atoms);
  return text === "0.00" ? text : `-${text}`;
}

type Plan = Omit<LimitOpenPlan, "leverage" | "spend" | "margin" | "cancelTickets" | "cancelOrders">;
/** `held` is the margin that goes in with the order: none for one that only reduces. */
export function waitingTerms(market: Pick<PlanMarket, "mark">, plan: Plan, { mode }: Pick<LimitTerms, "mode">, held: bigint, expiresAtMs: number): AppWaitingTerms {
  return {
    mode, limit_price_usd: billionthsText(plan.limit), distance_bps: Number(((plan.limit - market.mark) * 10_000n) / market.mark), expires_at_ms: expiresAtMs,
    held_usd: usdText(held), fills_now_size: billionthsText(plan.fillsNow), waits_size: billionthsText(plan.size - plan.fillsNow),
    fee_if_filled_now_usd: feeText(plan.feeIfTaken), fee_if_waited_usd: feeText(plan.feeIfWaited),
  };
}

export function refusalView({ refused, least, most }: PlanRefusal) {
  return { code: refused, ...(least !== undefined && { least_usd: feeText(least) }), ...(most !== undefined && { most }) };
}
