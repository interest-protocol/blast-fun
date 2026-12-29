import type { AppWaitingTerms } from "@blast/core/modules/social/contracts/app-perps-orders.ts";
import type { AppPerpRefusal } from "@blast/core/modules/social/contracts/app-perps.ts";

import { usdAtoms, usdText } from "../../amounts.ts";
import type { Refusal } from "./plans.ts";
import { billionthsText, costText } from "./shown.ts";
import type { LimitOpenPlan, LimitTerms, PlanMarket, PlanRefusal } from "./waiting-plans.ts";

/** Between the app's text and the whole numbers of `waiting-plans.ts`. */

const BILLIONTHS = 9;

/** A price in billionths from the text a person typed, or null when it isn't one above zero. */
export function priceFrom(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(text);
  const price = match ? BigInt(match[1]! + (match[2] ?? "").padEnd(BILLIONTHS, "0")) : 0n;
  return price > 0n ? price : null;
}

/** Money that a person may take out: "0.00" is a choice here. */
export const takeOutFrom = (text: string): bigint | null => (/^0+(?:\.0{1,2})?$/.test(text) ? 0n : usdAtoms(text));

type Plan = Omit<LimitOpenPlan, "leverage" | "spend" | "margin" | "blast" | "cancelTickets" | "cancelOrders">;
/** `held` is the margin that goes in with the order: none for one that only reduces. */
export function waitingTerms(market: Pick<PlanMarket, "mark">, plan: Plan, { mode }: Pick<LimitTerms, "mode">, held: bigint, expiresAtMs: number): AppWaitingTerms {
  return {
    mode, limit_price_usd: billionthsText(plan.limit), distance_bps: Number(((plan.limit - market.mark) * 10_000n) / market.mark), expires_at_ms: expiresAtMs,
    held_usd: usdText(held), fills_now_size: billionthsText(plan.fillsNow), waits_size: billionthsText(plan.size - plan.fillsNow),
    fee_if_filled_now_usd: costText(plan.feeIfTaken), fee_if_waited_usd: costText(plan.feeIfWaited),
  };
}

export function refusalView({ refused, least, most }: PlanRefusal | Refusal): AppPerpRefusal {
  const ceiling = typeof most === "bigint" ? { most_usd: usdText(most) } : most !== undefined && { most };
  return { code: refused, ...(least !== undefined && { least_usd: costText(least) }), ...ceiling };
}
