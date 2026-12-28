import { z } from "zod";

import type { AppPerpRefusal, AppPerpShown } from "@blast/core/modules/social/contracts/app-perps.ts";

import { usdAtoms, usdText } from "../../amounts.ts";
import { perpAction, type PerpActions, type PerpCaller, type PerpPriced } from "../actions.ts";
import { marginRatio, type PerpsAccount } from "@blast/core/modules/perps/aftermath/calls.ts";
import { partnerFeeSchema } from "@blast/core/modules/perps/aftermath/stops.ts";
import { leverageTransaction } from "./leverage.ts";
import { marketKey } from "./lists.ts";
import { abs, BILLIONTH, larger, MILLIONTH, traded, type Holding } from "@blast/core/modules/perps/aftermath/numbers.ts";
import { largestNew, noBook, roomInMarket, unusable, type Now, type Refusal } from "./plans.ts";
import type { PartnerFee } from "@blast/core/modules/perps/aftermath/contract.ts";
import { chargedFee, type BlastFee } from "./state.ts";
import { billionthsText, costText, feeBps, feeExact, feesView, holdingView, liquidationView, signedText } from "./shown.ts";
import { priceFrom, refusalView, takeOutFrom, waitingTerms } from "./waiting-answers.ts";
import { clientNumber, limitCloseTransaction, limitOpenTransaction, removeOrdersTransaction, WAITING_TYPES, type WaitingMode } from "./waiting-orders.ts";
import {
  planLeverage, planLimitClose, planLimitOpen, planRemoval, planTakeBack, type Direction, type LimitTerms, type PlanHolding, type PlanRefusal, type RemovalPlan,
} from "./waiting-plans.ts";
import { planMarket } from "./waiting-state.ts";

/** Limit orders, cancelling them, and a new leverage: what each asks, shows and builds. */

/** One market of one person, all from one moment. */
export type WaitingState = Readonly<{
  now: Now;
  /** Null when the account never used this market. */
  held: PlanHolding | null;
  /** Null before the first trade. */
  account: PerpsAccount | null;
  fee: BlastFee;
}>;
export type WaitingActionDependencies = Readonly<{
  /** `accountNumber` null is the account that the app trades with. A refusal when nothing can be said now. */
  read: (caller: PerpCaller, marketId: string, accountNumber: bigint | null) => Promise<WaitingState | AppPerpRefusal>;
  settings: () => Readonly<{ limit: boolean; cancelAllMarkets: number }>;
}>;

const whole = z.string().regex(/^\d{1,39}$/);
const signedWhole = z.string().regex(/^-?\d{1,39}$/);
const id = z.string().regex(/^0x[0-9a-f]{64}$/);
const ref = z.strictObject({ objectId: id, initialSharedVersion: whole });
const market = z.strictObject({ clearingHouse: ref, price: ref });
const account = z.strictObject({ account: ref, cap: ref });
const order = {
  market, direction: z.enum(["long", "short"]), size: whole, limit: whole, mode: z.enum(["standard", "post_only"]), expiresAtMs: z.number().int().positive(), fee: partnerFeeSchema.nullable(),
};
const limitOpenPlan = z.strictObject({
  ...order, account: account.nullable(), leverage: z.number().int(), holds: signedWhole.nullable(), approveFee: partnerFeeSchema.nullable(),
  /** The margin that the order puts in, by which a cancel knows later what it holds. */
  spend: whole, cancelTickets: z.array(id), cancelOrders: z.array(whole),
});
const limitClosePlan = z.strictObject({ ...order, account });
const removalPlan = z.strictObject({ account, markets: z.array(z.strictObject({ market, orders: z.array(whole), returns: whole })).min(1) });
const leveragePlan = z.strictObject({ market, account, leverage: z.number().int(), holds: signedWhole, spend: whole, returns: whole });
type RemovalStored = z.infer<typeof removalPlan>;

const texts = (values: readonly bigint[]) => values.map(String);
const numbers = (values: readonly string[]) => values.map(BigInt);
const isRefusal = <Found extends object>(found: Found | PlanRefusal | Refusal): found is PlanRefusal | Refusal => "refused" in found;
const isUnread = (state: WaitingState | AppPerpRefusal): state is AppPerpRefusal => "code" in state;

/** `aftermath:<account number>:<market>` */
function positionOf(positionId: string): Readonly<{ number: bigint; marketId: string }> {
  const [, number, marketId] = positionId.split(":");
  return { number: BigInt(number!), marketId: marketId! };
}

function refusedWith<Shown extends PerpPriced<never>["shown"]>(shown: Shown, refusal: AppPerpRefusal): PerpPriced<never> {
  return { shown, plan: null, refusal, spend: 0n, least: 0n };
}

type LimitNumbers = Readonly<{ direction: Direction; mode: WaitingMode; size: string; limit: string; expiresAtMs: number; fee: PartnerFee | null; approveFee?: PartnerFee | null }>;
/** The numbers of a limit order as they are in the bytes. Our number on it needs the order's id, so it comes with the build. */
const limitExact = (plan: LimitNumbers, opens: boolean, margin: string, cancels: readonly string[]) => ({
  order_type: Number(WAITING_TYPES[plan.mode]), side: (plan.direction === "long") !== opens, size: plan.size, price: plan.limit, margin, expires_at_ms: plan.expiresAtMs, order_numbers: cancels,
  fee: feeExact({ charged: plan.fee, approves: plan.approveFee ?? null }),
});

/** The holding after a trade of `size` at its limit, with the highest fee it can cost, and without money that the venue may pay. */
function filledAt({ market: { money } }: Now, before: Holding, buys: boolean, { size, limit, feeIfTaken }: Readonly<{ size: bigint; limit: bigint; feeIfTaken: bigint }>) {
  const sign = buys ? 1n : -1n;
  return traded(before, { base: sign * size * BILLIONTH, quote: sign * size * limit, fee: larger(0n, feeIfTaken) * MILLIONTH }, money.price);
}

export function createWaitingActions({ read, settings }: WaitingActionDependencies): PerpActions {
  const termsOf = (request: Readonly<{ limit_price_usd: string; mode: WaitingMode; expires_in_s: number }>): LimitTerms | null => {
    const limit = priceFrom(request.limit_price_usd);
    return limit === null ? null : { limit, mode: request.mode, expiresInSeconds: request.expires_in_s };
  };
  const expiryOf = ({ nowMs }: Now, { expiresInSeconds }: LimitTerms) => nowMs + expiresInSeconds * 1_000;

  const limitOpen = perpAction("limit_open", {
    side: "perp_limit", exit: false, plan: limitOpenPlan,
    async price(caller, request) {
      const marketId = request.market_id.slice(request.market_id.indexOf(":") + 1);
      const spend = usdAtoms(request.spend_usd) ?? 0n;
      const shown = { market_id: request.market_id, direction: request.direction, spend_usd: usdText(spend) } as const;
      if (!settings().limit) return refusedWith(shown, { code: "limit_off" });
      const state = await read(caller, marketId, null);
      if (isUnread(state)) return refusedWith(shown, state);
      const { now, held, fee } = state;
      const charged = chargedFee(fee, true);
      const approves = fee?.approved ? null : charged;
      const priced = planMarket(now);
      const base = { ...shown, price_usd: billionthsText(priced.mark), before: holdingView(now.holding, now.market, now.nowMs), setup_needed: state.account === null, ...(approves && { allows_fee_bps: feeBps(approves) }) };
      const stopped = unusable(now, now.nowMs) ?? noBook(now);
      if (stopped) return refusedWith(base, refusalView(stopped));
      const terms = termsOf(request);
      if (!terms) return refusedWith(base, { code: "limit_too_far" });
      const plan = planLimitOpen(priced, held, { ...terms, direction: request.direction, spend, leverage: request.leverage ?? null });
      if (isRefusal(plan)) return refusedWith(base, refusalView(plan));

      const buys = request.direction === "long";
      const ratio = marginRatio(plan.leverage);
      const none: Holding = { margin: 0n, base: 0n, quote: 0n, ratio, bids: 0n, asks: 0n };
      const gone = (side: "buy" | "sell") => held?.orders.reduce((sum, { number, side: of, left }) => (of === side && plan.cancelOrders.includes(number) ? sum + left : sum), 0n) ?? 0n;
      const start = now.holding ?? none;
      const after = filledAt(now, { ...start, ratio, margin: start.margin + plan.spend * MILLIONTH, bids: start.bids - gone("buy") * BILLIONTH, asks: start.asks - gone("sell") * BILLIONTH }, buys, plan);
      if (!roomInMarket(now.market, start.base, after.base)) {
        // At its own price, because a limit order doesn't need the order book of now.
        const most = usdText((largestNew(now.market, start.base) * plan.limit) / MILLIONTH);
        return refusedWith({ ...base, max_size_usd: most }, { code: "market_full", max_size_usd: most });
      }
      const expiresAtMs = expiryOf(now, terms);
      const stored = {
        market: now.market.refs, account: state.account, direction: request.direction, size: String(plan.size), limit: String(plan.limit), mode: request.mode, expiresAtMs,
        fee: charged, approveFee: approves, leverage: plan.leverage, holds: held ? String(held.base) : null, spend: String(plan.spend),
        cancelTickets: [...plan.cancelTickets], cancelOrders: texts(plan.cancelOrders),
      };
      return {
        shown: {
          ...base, leverage: plan.leverage, margin_usd: usdText(plan.spend), size: billionthsText(plan.size), size_usd: usdText(plan.value), worst_price_usd: billionthsText(plan.limit), price_limit: "enforced",
          fees: feesView(now, { blast: plan.blast, venue: plan.feeIfTaken - plan.blast }), most_you_can_lose_usd: usdText(plan.margin),
          after: holdingView(after, now.market, now.nowMs), liquidation: liquidationView(after, now.market, now.nowMs),
          removes: { stop: plan.cancelTickets.length > 0, waiting_orders: plan.cancelOrders.length }, waiting: waitingTerms(priced, plan, terms, plan.spend, expiresAtMs),
          exact: limitExact(stored, true, stored.spend, stored.cancelOrders),
        },
        plan: stored, refusal: null, spend: plan.spend, least: 0n,
      };
    },
    async build({ sender, orderId }, plan) {
      const transaction = limitOpenTransaction({
        sender, market: plan.market, account: plan.account, direction: plan.direction, size: BigInt(plan.size), worstPrice: BigInt(plan.limit), mode: plan.mode, orderId, expiresAtMs: plan.expiresAtMs,
        fee: plan.fee, approveFee: plan.approveFee, spend: BigInt(plan.spend), leverage: plan.leverage, holds: plan.holds === null ? null : BigInt(plan.holds),
        cancelTickets: plan.cancelTickets, cancelOrders: numbers(plan.cancelOrders),
      });
      return { transaction, toApprove: { exact: { ...limitExact(plan, true, plan.spend, plan.cancelOrders), client_number: String(clientNumber(orderId)) } } };
    },
  });

  /** It waits like every limit order, so the switch and the daily limit count. The way out that always works is a close at the market. */
  const limitClose = perpAction("limit_close", {
    side: "perp_limit", exit: false, plan: limitClosePlan,
    async price(caller, request) {
      const { number, marketId } = positionOf(request.position_id);
      const shown = { market_id: marketKey(marketId), position_id: request.position_id };
      if (!settings().limit) return refusedWith(shown, { code: "limit_off" });
      const state = await read(caller, marketId, number);
      if (isUnread(state)) return refusedWith(shown, state);
      const { held, account: own, fee } = state;
      if (!held || held.base === 0n || !own || !state.now.holding) return refusedWith(shown, { code: "already_gone" });
      // No step here can allow a fee, so an account that doesn't allow it yet pays none.
      const partnerFee = chargedFee(fee, false);
      const now: Now = partnerFee ? state.now : { ...state.now, blastFee: 0n };
      const priced = planMarket(now);
      const direction: Direction = held.base > 0n ? "long" : "short";
      const before = holdingView(state.now.holding, now.market, now.nowMs);
      const base = { ...shown, direction, leverage: held.leverage, price_usd: billionthsText(priced.mark), before };
      const stopped = unusable(now, now.nowMs) ?? noBook(now);
      if (stopped) return refusedWith(base, refusalView(stopped));
      const terms = termsOf(request);
      if (!terms) return refusedWith(base, { code: "limit_too_far" });
      const plan = planLimitClose(priced, held, { ...terms, shareBps: request.share_bps });
      if (isRefusal(plan)) return refusedWith(base, refusalView(plan));

      const after = filledAt(now, state.now.holding, held.base < 0n, plan);
      const expiresAtMs = expiryOf(now, terms);
      const stored = { market: now.market.refs, account: own, direction, size: String(plan.size), limit: String(plan.limit), mode: request.mode, expiresAtMs, fee: partnerFee };
      return {
        shown: {
          ...base, size: billionthsText(plan.size), size_usd: usdText(plan.value), worst_price_usd: billionthsText(plan.limit), price_limit: "enforced",
          fees: feesView(now, { blast: plan.blast, venue: plan.feeIfTaken - plan.blast }), after: holdingView(after, now.market, now.nowMs), liquidation: liquidationView(after, now.market, now.nowMs),
          // The money stays in the market when it fills: nobody is there to sign for it.
          closing: {
            share_bps: request.share_bps, returns_usd: null, least_returns_usd: null, profit_usd: signedText(after.profit), fees_usd: costText(larger(0n, plan.feeIfTaken)),
            stays_usd: usdText((after.margin < 0n ? 0n : after.margin) / MILLIONTH), may_close_all: false,
          },
          waiting: waitingTerms(priced, plan, terms, 0n, expiresAtMs), exact: limitExact(stored, false, "0", []),
        },
        plan: stored, refusal: null, spend: 0n, least: 0n,
      };
    },
    async build({ sender, orderId }, plan) {
      const transaction = limitCloseTransaction({
        sender, market: plan.market, account: plan.account, direction: plan.direction, size: BigInt(plan.size), worstPrice: BigInt(plan.limit), mode: plan.mode, orderId, expiresAtMs: plan.expiresAtMs, fee: plan.fee,
      });
      return { transaction, toApprove: { exact: { ...limitExact(plan, false, "0", []), client_number: String(clientNumber(orderId)) } } };
    },
  });

  type Removal = Readonly<{ state: WaitingState; removal: RemovalPlan }>;
  /** Several markets in one signature, all of them or none. */
  async function priceRemovals(
    caller: PerpCaller, marketIds: readonly string[], plan: (state: WaitingState, held: PlanHolding, marketId: string) => RemovalPlan | PlanRefusal | Refusal,
  ): Promise<PerpPriced<RemovalStored>> {
    const shown: Pick<AppPerpShown, "market_id"> = { market_id: marketIds.length === 1 ? marketKey(marketIds[0]!) : null };
    const most = settings().cancelAllMarkets;
    if (marketIds.length > most) return refusedWith(shown, { code: "too_large", most });
    const states = await Promise.all(marketIds.map((marketId) => read(caller, marketId, null)));
    const removals: Removal[] = [];
    for (const [index, state] of states.entries()) {
      if (isUnread(state)) return refusedWith(shown, state);
      if (!state.held || !state.account) return refusedWith(shown, { code: "already_gone" });
      // The markets are read one by one, and the account that the app uses can change between two of them.
      if (index > 0 && state.account.account.objectId !== removals[0]!.state.account!.account.objectId) return refusedWith(shown, { code: "account_changing" });
      const removal = plan(state, state.held, marketIds[index]!);
      if (isRefusal(removal)) return refusedWith(shown, refusalView(removal));
      removals.push({ state, removal });
    }
    const returns = removals.reduce((sum, { removal }) => sum + removal.returns, 0n);
    const only = removals.length === 1 ? removals[0]! : null;
    const markets = removals.map(({ state, removal }) => ({ market: state.now.market.refs, orders: texts(removal.orders), returns: String(removal.returns) }));
    return {
      shown: {
        ...shown, ...(only && beforeAndAfter(only)), returns_usd: usdText(returns), least_returns_usd: usdText(returns),
        removes: { stop: false, waiting_orders: removals.reduce((sum, { removal }) => sum + removal.orders.length, 0) },
        exact: { returns: String(returns), order_numbers: markets.flatMap(({ orders }) => orders), markets: markets.map(({ market: { clearingHouse }, ...rest }) => ({ market_id: marketKey(clearingHouse.objectId), ...rest })) },
      },
      plan: { account: removals[0]!.state.account!, markets }, refusal: null, spend: 0n, least: returns,
    };
  }

  function beforeAndAfter({ state: { now, held }, removal }: Removal): Pick<AppPerpShown, "before" | "after" | "direction" | "leverage"> {
    const { holding, market: on, nowMs } = now;
    if (!holding || holding.base === 0n) return { before: null, after: null, direction: null, leverage: null };
    const left = (side: "buy" | "sell") => held!.orders.reduce((sum, order) => (order.side === side && !removal.orders.includes(order.number) ? sum + order.left : sum), 0n) * BILLIONTH;
    const after = { ...holding, margin: holding.margin - removal.returns * MILLIONTH, bids: left("buy"), asks: left("sell") };
    return { before: holdingView(holding, on, nowMs), after: holdingView(after, on, nowMs), direction: holding.base < 0n ? "short" : "long", leverage: held!.leverage };
  }

  const buildRemoval = async ({ sender }: Readonly<{ sender: string }>, plan: RemovalStored) => ({
    transaction: removeOrdersTransaction({
      sender, account: plan.account, markets: plan.markets.map(({ market: of, orders, returns }) => ({ market: of, orders: numbers(orders), returns: BigInt(returns) })),
    }),
    toApprove: { exact: { returns: String(plan.markets.reduce((sum, { returns }) => sum + BigInt(returns), 0n)), order_numbers: plan.markets.flatMap(({ orders }) => orders) } },
  });

  const cancelWaiting = perpAction("cancel_waiting", {
    side: "perp_unwait", exit: true, plan: removalPlan,
    price(caller, request) {
      const chosen = new Map<string, bigint[]>();
      for (const orderId of request.waiting_order_ids) {
        const [, marketId, number] = orderId.split(":");
        chosen.set(marketId!, [...chosen.get(marketId!) ?? [], BigInt(number!)]);
      }
      return priceRemovals(caller, [...chosen.keys()], ({ now }, held, marketId) => {
        const wanted = chosen.get(marketId)!;
        const removal = planRemoval(planMarket(now), held, wanted);
        const stopped = unusable(now, now.nowMs);
        if (isRefusal(removal) || !stopped || removal.returns === 0n) return removal;
        // Taking money out needs a fresh price, a cancel doesn't. A price that is late comes back in seconds; without one the orders still go.
        return longWithoutPrice(now) || stopped.refused !== "price_stale" ? { ...removal, returns: 0n } : stopped;
      });
    },
    build: buildRemoval,
  });

  const takeBack = perpAction("take_back", {
    side: "perp_unwait", exit: true, plan: removalPlan,
    price: (caller, request) => priceRemovals(caller, [...new Set(request.market_ids.map((marketId) => marketId.slice(marketId.indexOf(":") + 1)))], ({ now }, held) => {
      const removal = planTakeBack(held);
      return isRefusal(removal) || removal.returns === 0n ? removal : unusable(now, now.nowMs) ?? removal;
    }),
    build: buildRemoval,
  });

  const setLeverage = perpAction("set_leverage", {
    side: "perp_leverage", exit: false, plan: leveragePlan,
    async price(caller, request) {
      const { number, marketId } = positionOf(request.position_id);
      const shown = { market_id: marketKey(marketId), position_id: request.position_id, leverage: request.leverage };
      const state = await read(caller, marketId, number);
      if (isUnread(state)) return refusedWith(shown, state);
      const { now, held, account: own } = state;
      const { holding, market: on, nowMs } = now;
      if (!held || held.base === 0n || !own || !holding) return refusedWith(shown, { code: "already_gone" });
      const priced = planMarket(now);
      const base = { ...shown, direction: held.base > 0n ? "long" as const : "short" as const, price_usd: billionthsText(priced.mark), before: holdingView(holding, on, nowMs) };
      const stopped = unusable(now, nowMs);
      if (stopped) return refusedWith(base, refusalView(stopped));
      const most = planLeverage(priced, held, { leverage: request.leverage, takeOut: 0n });
      if (isRefusal(most)) return refusedWith(base, refusalView(most));
      const known = { ...base, max_take_out_usd: usdText(most.mostReturns) };
      const takeOut = takeOutFrom(request.take_out_usd);
      const plan = takeOut === null ? { refused: "margin_too_low" as const } : planLeverage(priced, held, { leverage: request.leverage, takeOut });
      if (isRefusal(plan)) return refusedWith(known, refusalView(plan));

      const after = { ...holding, ratio: marginRatio(plan.leverage), margin: holding.margin + (plan.spend - plan.returns) * MILLIONTH };
      const stored = { market: on.refs, account: own, leverage: plan.leverage, holds: String(held.base), spend: String(plan.spend), returns: String(plan.returns) };
      return {
        shown: {
          ...known, spend_usd: usdText(plan.spend), size: billionthsText(abs(held.base)), returns_usd: usdText(plan.returns), least_returns_usd: usdText(plan.returns), most_you_can_lose_usd: usdText(plan.margin),
          after: holdingView(after, on, nowMs), liquidation: liquidationView(after, on, nowMs), exact: leverageExact(stored),
        },
        plan: stored, refusal: null, spend: plan.spend, least: plan.returns, leverageBefore: held.leverage,
      };
    },
    async build({ sender }, plan) {
      const transaction = leverageTransaction({
        sender, market: plan.market, account: plan.account, leverage: plan.leverage, holds: BigInt(plan.holds), spend: BigInt(plan.spend), returns: BigInt(plan.returns),
      });
      return { transaction, toApprove: { exact: leverageExact(plan) } };
    },
  });

  return Object.freeze({ limit_open: limitOpen, limit_close: limitClose, cancel_waiting: cancelWaiting, take_back: takeBack, set_leverage: setLeverage });
}

const leverageExact = ({ leverage, holds, spend, returns }: z.infer<typeof leveragePlan>) => ({ leverage_ratio: String(marginRatio(leverage)), holds, margin: spend, returns });

/** A price that has been too old for this long doesn't come back by asking again. */
const PRICE_GONE_MS = 60_000;
const longWithoutPrice = ({ market: { index, money }, nowMs }: Now) => [index, money].some(({ atMs, goodForMs }) => nowMs - atMs > goodForMs + PRICE_GONE_MS);
