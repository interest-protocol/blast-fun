import { z } from "zod";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import type { Condition, MarketEvent, Rule, SavedRule } from "./types.ts";

export const MARKET_FRESH_MS = 15_000;
export const freshMarketTime = (at: number) => Math.abs(Date.now() - at) <= MARKET_FRESH_MS;

const address = z.string().regex(SUI_OBJECT_ID_PATTERN);
const venue = z.enum(["blast", "suipump", "popular"]);
const symbol = z.string().regex(/^[A-Za-z0-9_….-]{1,128}$/u);
const unsigned = z.string().regex(/^(0|[1-9]\d{0,19})$/);
const amount = z.string().regex(/^(0|[1-9]\d{0,19})(?:\.\d{1,10})?$/);
const price = z
  .string()
  .regex(/^(0|[1-9]\d{0,19})(?:\.\d{1,38})?$/)
  .regex(/[1-9]/);
const minutes = z.int().min(1).max(60);
const condition = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.enum([
      "created",
      "open",
      "bonded",
      "migrated",
      "creatorBuy",
      "creatorSell",
      "smartBuy",
      "everyTrade",
      "timer",
    ]),
  }),
  z.strictObject({ kind: z.enum(["buy", "sell"]), minSui: amount }),
  z.strictObject({ kind: z.literal("volume"), minutes, minSui: amount }),
  z.strictObject({
    kind: z.literal("buyers"),
    minutes,
    minSui: amount,
    count: z.int().min(1).max(10000),
  }),
  z.strictObject({
    kind: z.enum(["drop", "rise", "volumeRise", "liquidityDrop"]),
    bps: z.int().positive().max(1000000),
    minutes,
  }),
  z.strictObject({ kind: z.enum(["above", "below"]), price }),
]);
const action = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("notify") }),
  z.strictObject({
    kind: z.enum(["paperBuy", "paperSell"]),
    amount: amount.regex(/[1-9]/),
    slippageBps: z.int().min(1).max(1000),
    count: z.int().min(1).max(100),
    intervalMinutes: z.int().min(0).max(43200),
    limitPrice: price.optional(),
  }),
]);
const scope = z.strictObject({
  venues: z
    .array(venue)
    .min(1)
    .max(3)
    .refine((values) => new Set(values).size === values.length),
  launchId: address.optional(),
  symbol: symbol.optional(),
});

export function autoEligible(rule: SavedRule) {
  return (
    rule.state === "active" &&
    rule.action.kind === "notify" &&
    rule.scope.venues.length === 1 &&
    rule.scope.venues[0] === "blast" &&
    !["timer", "bonded", "migrated"].includes(rule.condition.kind)
  );
}
// A creation alert can precede an opening round. Never spend the single
// simulated attempt on a curve that has not opened for ordinary trades.
export function autoTrigger(rule: SavedRule): Condition | null {
  if (!autoEligible(rule)) return null;
  return rule.condition.kind === "created" ? { kind: "open" } : rule.condition;
}

export function waitsForPrice({ action, condition }: Rule) {
  return (
    action.kind !== "notify" &&
    (action.limitPrice !== undefined || (action.kind === "paperSell" && condition.kind === "above"))
  );
}
function validAction({ scope, action, condition }: Rule) {
  if (condition.kind === "timer" && (!scope.launchId || action.kind === "notify")) return false;
  if (action.kind === "notify") return true;
  if (action.count > 1 && action.intervalMinutes === 0) return false;
  if (action.kind === "paperSell" && !scope.launchId) return false;
  if (action.kind === "paperBuy" && (action.amount.split(".")[1]?.length ?? 0) > 9) return false;
  return true;
}
export const ruleSchema = z
  .strictObject({ scope, condition, action })
  .refine(({ scope, condition, action }) => {
    if (scope.launchId && scope.venues.length !== 1) return false;
    if (scope.symbol && !scope.launchId) return false;
    if ((condition.kind === "drop" || condition.kind === "liquidityDrop") && condition.bps > 10000)
      return false;
    if ("minSui" in condition && (condition.minSui.split(".")[1]?.length ?? 0) > 9) return false;
    return validAction({ scope, condition, action });
  }) satisfies z.ZodType<Rule>;

export const eventSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[\w:./-]+$/),
  at: z.int().positive(),
  checkpoint: z.int().nonnegative(),
  venue,
  launchId: address,
  symbol,
  kind: z.enum(["created", "open", "bonded", "migrated", "buy", "sell"]),
  coinType: z.string().regex(COIN_TYPE).optional(),
  wallet: address.optional(),
  creator: address.optional(),
  mist: unsigned.optional(),
  price: price.optional(),
  liquidityMist: unsigned.optional(),
  smart: z.boolean().optional(),
}) satisfies z.ZodType<MarketEvent>;
