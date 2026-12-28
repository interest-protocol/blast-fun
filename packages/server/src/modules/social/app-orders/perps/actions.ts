import type { Transaction } from "@mysten/sui/transactions";
import type { z } from "zod";

import type { AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";
import type { AppPerpAction, AppPerpQuoteRequest, AppPerpRefusal, AppPerpShown, AppPerpSide } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { ReadyWallet } from "../wallets.ts";

/**
 * One thing a person can do with perps: it prices a request, and later builds exactly what that price said. The shared
 * part around it (`quotes.ts` here) checks the switches, the dollars and the daily network fee, seals the plan, and the
 * order engine calls `build` for the transaction. An action stores nothing and knows no order.
 */
export type PerpCaller = Readonly<{ accountId: string; wallet: ReadyWallet; contractsVersion: number; signal: AbortSignal }>;

/** Plain JSON: it is sealed into the price and stored with the order. Whole numbers are text (`plainPlan`). */
export type PerpPlan = Readonly<Record<string, unknown>>;

/** Whole numbers as text and bytes as hex, for a plan. */
export function plainPlan(value: Readonly<Record<string, unknown>>): PerpPlan {
  const plain = (each: unknown): unknown => {
    if (typeof each === "bigint") return String(each);
    if (each instanceof Uint8Array) return Buffer.from(each).toString("hex");
    if (Array.isArray(each)) return each.map(plain);
    return each !== null && typeof each === "object" ? Object.fromEntries(Object.entries(each).map(([key, inside]) => [key, plain(inside)])) : each;
  };
  return plain(value) as PerpPlan;
}

export type PerpPriced<Plan extends PerpPlan> = Readonly<{
  /** Only what this action fills. The rest is null. */
  shown: Partial<AppPerpShown> & Pick<AppPerpShown, "market_id">;
  /** Null together with a `refusal`: the numbers may still be worth showing. */
  plan: Plan | null;
  refusal: AppPerpRefusal | null;
  /** USDC atoms that leave the wallet, exactly. */
  spend: bigint;
  /** The least USDC atoms that the transaction brings to the wallet, or it does nothing at all. */
  least: bigint;
}>;

export type PerpBuild = Readonly<{
  transaction: Transaction;
  /** Goes to the phone inside `to_approve`: what its own check needs and the bytes don't say, such as a stop's values and salt. */
  proof?: Readonly<Record<string, unknown>>;
}> | Readonly<{ refused: AppStopReason }>;

type Ask = Readonly<{ sender: string; /** The app's own, for a number on the order. */ orderId: string; signal: AbortSignal }>;
export type PerpActionOf<Request, Plan extends PerpPlan, Stored = Plan> = Readonly<{
  side: AppPerpSide;
  /** A way out. No switch stops it, nor our daily limit on network fees. */
  exit: boolean;
  /** Checks a plan that comes back from its seal or from the database, and may turn it into what `build` takes. */
  plan: z.ZodType<Stored, unknown>;
  price(caller: PerpCaller, request: Request): Promise<PerpPriced<Plan>>;
  /** What changed since the price refuses here or fails on Sui. The plan is never adapted. */
  build(ask: Ask, plan: Stored): Promise<PerpBuild>;
}>;

type RequestFor<Name extends AppPerpAction> = Extract<AppPerpQuoteRequest["request"], Readonly<{ action: Name }>>;
/** An action as the shared part sees it: by name, with a plan it can't read. */
export type PerpAction = Omit<PerpActionOf<unknown, PerpPlan>, "plan" | "build"> & Readonly<{ build(ask: Ask, plan: unknown): Promise<PerpBuild> }>;
/** One for each name and venue. */
export type PerpActions = Readonly<Partial<Record<AppPerpAction, PerpAction>>>;

/** The routes and this type agree on the request of each name, so nobody else has to check it. */
export function perpAction<Name extends AppPerpAction, Plan extends PerpPlan, Stored>(_name: Name, { plan, price, build, ...action }: PerpActionOf<RequestFor<Name>, Plan, Stored>): PerpAction {
  return { ...action, price: (caller, request) => price(caller, request as RequestFor<Name>), build: (ask, stored) => build(ask, plan.parse(stored)) };
}
