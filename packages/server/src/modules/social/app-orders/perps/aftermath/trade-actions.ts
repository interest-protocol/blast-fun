import { z } from "zod";

import type { AppPerpRefusal, AppPerpShown } from "@blast/core/modules/social/contracts/app-perps.ts";

import { usdAtoms, usdText } from "../../amounts.ts";
import { perpAction, plainPlan, type PerpActions, type PerpBuild, type PerpCaller, type PerpPlan, type PerpPriced } from "../actions.ts";
import { marginRatio, type Ticket } from "@blast/core/modules/perps/aftermath/calls.ts";
import { marketKey } from "./lists.ts";
import { abs, BILLIONTH, larger, liquidationPrice, markPrice, times, type Holding } from "@blast/core/modules/perps/aftermath/numbers.ts";
import { directionOf, largestOpen, planClose, planFlip, planMargin, planOpen, planSettled, removable, toAtoms, type Direction, type Now } from "./plans.ts";
import { atomsUp, costText, feeBps, feeExact, feesView, holdingView, liquidationView, priceText, dollarsText, signedText, sizeText } from "./shown.ts";
import { chargedFee, feeInList, nowOf, type AftermathState, type MarketOfPerson } from "./state.ts";
import type { PartnerFee } from "@blast/core/modules/perps/aftermath/contract.ts";
import { newSalt, partnerFeeSchema, stopHash, stopProof, stopTicketSchema, WHOLE_POSITION, type StopTicket } from "@blast/core/modules/perps/aftermath/stops.ts";
import { priceFrom, refusalView } from "./waiting-answers.ts";
import {
  addMarginTransaction, closeTransaction, flipTransaction, openTransaction, removeMarginTransaction, settleTransaction, stopTransaction, withdrawTransaction,
} from "./transactions.ts";

/** What a person does with a position at Aftermath: each action's price, and the transaction that does exactly that. */

const DEFAULT_SLIPPAGE_BPS = 50;
const STOP_MS = 30 * 86_400_000;
const EVERYTHING = 10_000;
const NOTHING = { spend: 0n, least: 0n } as const;

const whole = z.string().regex(/^-?\d{1,78}$/).transform(BigInt);
const id = z.string().regex(/^0x[0-9a-f]{64}$/);
const ref = z.object({ objectId: id, initialSharedVersion: z.string() });
const marketRefs = z.object({ clearingHouse: ref, price: ref });
const accountRefs = z.object({ account: ref, cap: ref });
const direction = z.enum(["long", "short"]);
const removes = { cancelTickets: z.array(id), cancelOrders: z.array(whole) };
const order = { market: marketRefs, direction, size: whole, worstPrice: whole, fee: partnerFeeSchema.nullable() };
const approveFee = partnerFeeSchema.nullable();
const openPlan = z.object({ ...order, ...removes, approveFee, account: accountRefs.nullable(), spend: whole, leverage: z.number(), holds: whole.nullable(), stop: stopTicketSchema.nullable() });
/** The account's number, and how many orders waited there when it was priced: one that came since would open a position again later. */
const waits = z.object({ account: whole, orders: z.number().int() });
const closePlan = z.union([
  z.object({
    ...order, ...removes, account: accountRefs,
    returns: z.discriminatedUnion("of", [z.object({ of: z.literal("all"), least: whole }), z.object({ of: z.literal("part"), atoms: whole, holds: whole })]), waits: waits.nullable(),
  }),
  z.object({ settled: z.literal(true), market: marketRefs, account: accountRefs, least: whole, ...removes, waits }),
]);
const flipPlan = z.object({ ...order, ...removes, approveFee, account: accountRefs, leverage: z.number(), holds: whole, add: whole, stop: stopTicketSchema.nullable(), waits });
const marginPlan = z.object({ market: marketRefs, account: accountRefs, atoms: whole, holds: whole });
const stopPlan = z.object({
  account: accountRefs, cancelTickets: z.array(id), set: z.object({ ticket: z.object({ id, executor: id }).nullable(), stop: stopTicketSchema, market: marketRefs, holds: whole }).nullable(),
});
const withdrawPlan = z.object({ account: accountRefs, atoms: whole });
const accountInPlan = z.object({ account: z.object({ account: ref }) });
const stopInPlan = z.union([z.object({ stop: stopTicketSchema }).transform(({ stop }) => stop), z.object({ set: z.object({ stop: stopTicketSchema }) }).transform(({ set }) => set.stop)]);
/** The stop that a plan puts on Sui, for the record of its values. Its account is null when the same transaction makes it. */
export function newStopOf(plan: PerpPlan): Readonly<{ hash: string; ticket: PerpPlan; perpsAccount: string | null }> | null {
  const stop = stopInPlan.safeParse(plan).data;
  return stop ? { hash: Buffer.from(stopHash(stop)).toString("hex"), ticket: plainPlan(stop), perpsAccount: accountInPlan.safeParse(plan).data?.account.account.objectId ?? null } : null;
}

type Priced = PerpPriced<PerpPlan>;
type Here = MarketOfPerson & Readonly<{
  now: Now; mark: bigint;
  /** What this trade pays Blast, and what it allows first. */
  charged: PartnerFee | null; approves: PartnerFee | null;
}>;
/** A market where the person has a position. */
type Held = Here & Readonly<{ account: NonNullable<Here["account"]>; now: Now & Readonly<{ holding: Holding }> }>;

const wadPrice = (text: string) => { const price = priceFrom(text); return price === null ? null : price * BILLIONTH; };
const chainId = (key: string) => key.slice(key.lastIndexOf(":") + 1);
const positionKey = (number: bigint, marketId: string) => `aftermath:${number}:${marketId}`;

const refuses = (code: AppPerpRefusal["code"], shown: Priced["shown"], more: Record<string, unknown> = {}): Priced => ({ shown, plan: null, refusal: { code, ...more }, ...NOTHING });

type Paid = Readonly<{ blast: bigint; venue: bigint }>;
const bothFees = ({ blast, venue }: Paid) => costText(atomsUp(blast) + atomsUp(venue));
const eachFee = (now: Now, { blast, venue }: Paid) => feesView(now, { blast: atomsUp(blast), venue: atomsUp(venue) });

/** At the higher of the stop's prices, because a fee is a part of the size there: nobody pays more than this for reaching a price. */
function feesOfStop(now: Now & Readonly<{ holding: Holding }>, { stopLoss, takeProfit }: StopTicket) {
  const size = times(abs(now.holding.base), larger(stopLoss ?? 0n, takeProfit ?? 0n));
  return eachFee(now, { blast: times(size, now.blastFee), venue: times(size, now.market.takerFee) });
}

const closing = (view: Partial<NonNullable<AppPerpShown["closing"]>> & Readonly<{ share_bps: number }>): AppPerpShown["closing"] =>
  ({ returns_usd: null, least_returns_usd: null, profit_usd: null, fees_usd: null, stays_usd: null, may_close_all: false, ...view });

export type AftermathTradeDependencies = Readonly<{
  state: AftermathState;
  /** The address that may run stops, or null while there are none. */
  executor: () => string | null;
  salt?: () => Uint8Array;
}>;

export function createAftermathTradeActions({ state, executor, salt = newSalt }: AftermathTradeDependencies): PerpActions {
  /** `leaves` is a way out, and `opens` a trade that opens a position. */
  type Way = Readonly<{ leaves?: boolean; opens?: boolean }>;
  async function look(caller: PerpCaller, marketId: string, number: bigint | null, { leaves = false, opens = false }: Way): Promise<Here | "changing" | null> {
    const read = await state.read(caller.wallet.address, marketId, number, caller.signal, leaves);
    if (read === null || read === "changing") return read;
    const fee = feeInList(read.fee, caller.listedFee);
    const charged = chargedFee(fee, opens);
    return { ...read, mark: markPrice(read.market, read.nowMs), now: nowOf(read, charged), charged, approves: fee?.approved ? null : charged };
  }

  /** The position that an id names, or the reason why there is nothing to do with it. */
  async function heldBy(caller: PerpCaller, positionId: string, way: Way = {}): Promise<Held | Priced> {
    const [, number, marketId] = positionId.split(":");
    const shown = { market_id: marketKey(marketId!), position_id: positionId };
    const here = await look(caller, marketId!, BigInt(number!), way);
    if (here === "changing") return refuses("account_changing", shown);
    if (!here?.account || !here.now.holding || here.now.holding.base === 0n) return refuses("already_gone", shown);
    return here as Held;
  }
  const isPriced = (here: Held | Priced): here is Priced => "refusal" in here;

  const seenOf = ({ market, now, mark, account, position, approves }: Here): Priced["shown"] => ({
    ...(approves && { allows_fee_bps: feeBps(approves) }),
    market_id: marketKey(market.marketId), price_usd: priceText(mark), setup_needed: account === null,
    ...(account && position && position.base !== 0n && { position_id: positionKey(account.number, market.marketId), before: holdingView(now.holding!, market, now.nowMs) }),
  });
  const holdsOf = ({ now }: Held) => now.holding.base / BILLIONTH;
  const waitsOf = ({ account, position }: Held) => ({ account: account.number, orders: position!.orders });
  const stillWaits = async (market: string, { account, orders }: z.output<typeof waits>, signal: AbortSignal) => (await state.waitingCount(account, market, signal)) === orders;
  const cancelled = ({ stops, waiting }: Here) => ({ cancelTickets: stops.map(({ ticket }) => ticket.id), cancelOrders: waiting.pending.map(({ orderId }) => orderId) });
  const exactRemoval = ({ cancelTickets, cancelOrders }: ReturnType<typeof cancelled>) => ({ cancel_tickets: cancelTickets, cancel_orders: cancelOrders.map(String) });
  const removesView = ({ cancelTickets, cancelOrders }: ReturnType<typeof cancelled>) => ({ stop: cancelTickets.length > 0, waiting_orders: cancelOrders.length });

  type StopAsk = Readonly<{ stop_loss_usd?: string | null | undefined; take_profit_usd?: string | null | undefined }>;
  /** Refuses a stop that would run at once, or only after a liquidation. */
  function stopOf(here: Here, held: Direction, ask: StopAsk, liquidation: bigint | null): StopTicket | null | AppPerpRefusal {
    const typed = [ask.stop_loss_usd ?? null, ask.take_profit_usd ?? null];
    if (typed.every((text) => text === null)) return null;
    const runs = executor();
    if (runs === null) return { code: "stop_off" };
    const [stopLoss, takeProfit] = typed.map((text) => (text === null ? null : wadPrice(text)));
    const below = (price: bigint, other: bigint) => (held === "long" ? price < other : price > other);
    if (typed[0] !== null && (stopLoss == null || !below(stopLoss, here.mark) || (liquidation !== null && !below(liquidation, stopLoss)))) return { code: "stop_wrong", which: "stop_loss" };
    if (typed[1] !== null && (takeProfit == null || !below(here.mark, takeProfit))) return { code: "stop_wrong", which: "take_profit" };
    return { executor: runs, market: here.market.marketId, direction: held, stopLoss: stopLoss ?? null, takeProfit: takeProfit ?? null, expiresAtMs: BigInt(here.nowMs + STOP_MS), salt: salt(), fee: here.charged };
  }
  const isRefused = (stop: StopTicket | null | AppPerpRefusal): stop is AppPerpRefusal => stop !== null && "code" in stop;
  const stopView = (stop: StopTicket | null) => (stop && {
    stop_loss_usd: stop.stopLoss === null ? null : priceText(stop.stopLoss), take_profit_usd: stop.takeProfit === null ? null : priceText(stop.takeProfit), stop_expires_at_ms: Number(stop.expiresAtMs),
  });
  const proofOf = (stop: StopTicket | null) => (stop ? { toApprove: { proof: stopProof(stop) } } : {});

  /** Opens a position or adds to the one that `held` says. */
  function priceOpen(here: Here, action: "open" | "increase", ask: StopAsk & Readonly<{ direction: Direction; spend_usd: string; leverage: number | null; slippage_bps?: number | undefined }>): Priced {
    const { market, account, position, now } = here;
    const spend = usdAtoms(ask.spend_usd) ?? 0n;
    const shown: Priced["shown"] = { ...seenOf(here), direction: ask.direction, spend_usd: usdText(spend), leverage: ask.leverage };
    const grows = position !== null && position.base !== 0n;
    // An open that finds a position could be the same tap twice.
    if (action === "open" && grows) return refuses("position_open", shown);
    const slippageBps = ask.slippage_bps ?? DEFAULT_SLIPPAGE_BPS;
    const largest = largestOpen(now, ask.direction, slippageBps);
    const most = { max_size_usd: largest === null ? null : dollarsText(largest) };
    const plan = planOpen(now, { direction: ask.direction, spend, leverage: ask.leverage, slippageBps });
    if ("refused" in plan) {
      const full = plan.refused === "market_full" || plan.refused === "no_liquidity";
      return { ...refuses("already_gone", { ...shown, ...most }), refusal: { ...refusalView(plan), ...(full && most) } };
    }
    const stop = stopOf(here, ask.direction, ask, plan.liquidation);
    // What an earlier position left goes first. A position that grows keeps its stop and its orders.
    const gone = grows ? { cancelTickets: [], cancelOrders: [] } : cancelled(here);
    const holds = position && position.base / BILLIONTH;
    const priced = {
      ...shown, ...most, leverage: plan.leverage, size: sizeText(plan.size * BILLIONTH), size_usd: dollarsText(plan.cost), margin_usd: usdText(toAtoms(plan.after.margin)),
      price_usd: priceText(plan.price), worst_price_usd: priceText(plan.worstPrice * BILLIONTH), price_limit: "enforced", fees: eachFee(now, plan.fees),
      liquidation: liquidationView(plan.after, market, now.nowMs), most_you_can_lose_usd: usdText((now.holding ? toAtoms(now.holding.margin) : 0n) + spend),
      after: holdingView(plan.after, market, now.nowMs), removes: removesView(gone), ...(!isRefused(stop) && stopView(stop)),
      exact: {
        size: String(plan.size), worst_price: String(plan.worstPrice), margin: String(spend), returns: null, leverage_ratio: String(marginRatio(plan.leverage)), order_type: 1, fee: feeExact(here),
        holds: holds === null ? null : String(holds), ...exactRemoval(gone),
      },
    } satisfies Priced["shown"];
    if (isRefused(stop)) return { shown: priced, plan: null, refusal: stop, ...NOTHING };
    return {
      shown: priced, refusal: null, spend, least: 0n,
      plan: plainPlan({ market: market.refs, account: account?.refs ?? null, direction: ask.direction, size: plan.size, worstPrice: plan.worstPrice, spend, leverage: plan.leverage, holds, stop, fee: here.charged, approveFee: here.approves, ...gone }),
    };
  }
  const buildOpen = async ({ sender }: { sender: string }, plan: z.output<typeof openPlan>): Promise<PerpBuild> =>
    ({ transaction: openTransaction({ sender, ...plan }), ...proofOf(plan.stop) });

  /** Out of a market that Aftermath closed for good, at its last price. */
  async function priceSettled(caller: PerpCaller, here: Held, shown: Priced["shown"]): Promise<Priced> {
    const last = await state.settlement(here.market.marketId, caller.signal);
    if (!last) return refuses("market_closed", shown);
    // The contract wants every one of them named.
    if (here.waiting.unlisted > 0) return refuses("account_changing", shown);
    const { returns, least, profit } = planSettled(here.now.holding, here.account.free, last);
    const gone = cancelled(here);
    return {
      shown: {
        ...shown, price_usd: priceText(last.price), price_limit: "enforced", after: null, removes: removesView(gone),
        closing: closing({ share_bps: EVERYTHING, returns_usd: usdText(returns), least_returns_usd: usdText(least), profit_usd: signedText(profit), fees_usd: "0.00" }),
        exact: { settled: true, returns: String(least), ...exactRemoval(gone) },
      },
      refusal: null, spend: 0n, least, plan: plainPlan({ settled: true, market: here.market.refs, account: here.account.refs, least, ...gone, waits: waitsOf(here) }),
    };
  }

  async function changeMargin(caller: PerpCaller, positionId: string, amount: string, adds: boolean): Promise<Priced> {
    const here = await heldBy(caller, positionId, { leaves: !adds });
    if (isPriced(here)) return here;
    const atoms = usdAtoms(amount) ?? 0n;
    const shown: Priced["shown"] = { ...seenOf(here), direction: directionOf(here.now.holding), spend_usd: adds ? usdText(atoms) : "0.00", max_take_out_usd: usdText(removable(here.now)) };
    const plan = planMargin(here.now, adds ? atoms : -atoms);
    if ("refused" in plan) return { ...refuses("already_gone", shown), refusal: refusalView(plan) };
    const after = holdingView(plan.after, here.market, here.nowMs);
    const margin = usdText(toAtoms(plan.after.margin));
    return {
      shown: {
        ...shown, margin_usd: margin, after, liquidation: liquidationView(plan.after, here.market, here.nowMs), most_you_can_lose_usd: margin,
        ...(!adds && { returns_usd: usdText(atoms), least_returns_usd: usdText(atoms) }), exact: { margin: String(adds ? atoms : 0n), returns: adds ? null : String(atoms), holds: String(holdsOf(here)) },
      },
      refusal: null, spend: adds ? atoms : 0n, least: adds ? 0n : atoms, plan: plainPlan({ market: here.market.refs, account: here.account.refs, atoms, holds: holdsOf(here) }),
    };
  }

  return Object.freeze({
    open: perpAction("open", {
      side: "perp_open", exit: false, plan: openPlan, build: buildOpen,
      async price(caller, ask) {
        const here = await look(caller, chainId(ask.market_id), null, { opens: true });
        const shown = { market_id: ask.market_id, direction: ask.direction };
        if (here === "changing") return refuses("account_changing", shown);
        return here ? priceOpen(here, "open", ask) : refuses("market_closed", shown);
      },
    }),
    increase: perpAction("increase", {
      side: "perp_increase", exit: false, plan: openPlan, build: buildOpen,
      async price(caller, ask) {
        const here = await heldBy(caller, ask.position_id, { opens: true });
        return isPriced(here) ? here : priceOpen(here, "increase", { ...ask, direction: directionOf(here.now.holding), leverage: null });
      },
    }),
    close: perpAction("close", {
      side: "perp_close", exit: true, plan: closePlan,
      async price(caller, ask) {
        const here = await heldBy(caller, ask.position_id, { leaves: true });
        if (isPriced(here)) return here;
        const { market, account, now, waiting: { unlisted } } = here;
        const held = directionOf(now.holding);
        const shown: Priced["shown"] = { ...seenOf(here), direction: held };
        const all = ask.share_bps === EVERYTHING;
        if (market.paused !== 0 && all) return priceSettled(caller, here, shown);
        const plan = planClose(now, { shareBps: ask.share_bps, slippageBps: ask.slippage_bps ?? DEFAULT_SLIPPAGE_BPS, free: account.free, ordersStay: unlisted > 0 });
        if ("refused" in plan) return { ...refuses("already_gone", shown), refusal: refusalView(plan) };
        const gone = all ? cancelled(here) : { cancelTickets: [], cancelOrders: [] };
        return {
          shown: {
            ...shown, size: sizeText(plan.size * BILLIONTH), size_usd: dollarsText(plan.cost), price_usd: priceText(plan.price), worst_price_usd: priceText(plan.worstPrice * BILLIONTH),
            price_limit: "enforced", fees: eachFee(now, plan.fees), after: holdingView(plan.after, market, now.nowMs), liquidation: liquidationView(plan.after, market, now.nowMs), removes: { ...removesView(gone), waiting_orders_left: all ? unlisted : 0 },
            closing: closing({
              share_bps: ask.share_bps, returns_usd: usdText(plan.returns), least_returns_usd: usdText(plan.least), profit_usd: signedText(times(plan.profit, market.money.price)), fees_usd: bothFees(plan.fees),
              ...(all && unlisted > 0 && { stays_usd: usdText(plan.stays) }),
            }),
            exact: { size: String(all ? WHOLE_POSITION : plan.size), worst_price: String(plan.worstPrice), margin: null, returns: String(plan.least), holds: all ? null : String(holdsOf(here)), order_type: 1, fee: feeExact(here), ...exactRemoval(gone) },
          },
          refusal: null, spend: 0n, least: plan.least,
          plan: plainPlan({
            market: market.refs, account: account.refs, direction: held, size: plan.size, worstPrice: plan.worstPrice, fee: here.charged, ...gone,
            returns: all ? { of: "all", least: plan.least } : { of: "part", atoms: plan.returns, holds: holdsOf(here) }, waits: all ? waitsOf(here) : null,
          }),
        };
      },
      async build({ sender, signal }, plan) {
        if (plan.waits && !(await stillWaits(plan.market.clearingHouse.objectId, plan.waits, signal))) return { refused: "price_changed" };
        return { transaction: "settled" in plan ? settleTransaction({ sender, ...plan }) : closeTransaction({ sender, ...plan }) };
      },
    }),
    flip: perpAction("flip", {
      side: "perp_flip", exit: false, plan: flipPlan,
      async price(caller, ask) {
        const here = await heldBy(caller, ask.position_id, { opens: true });
        if (isPriced(here)) return here;
        const { market, account, now } = here;
        const old = directionOf(now.holding);
        const next: Direction = old === "long" ? "short" : "long";
        const shown: Priced["shown"] = { ...seenOf(here), direction: next };
        const plan = planFlip(now, { leverage: ask.leverage ?? null, slippageBps: ask.slippage_bps ?? DEFAULT_SLIPPAGE_BPS });
        if ("refused" in plan) return { ...refuses("already_gone", shown), refusal: refusalView(plan) };
        const stop = stopOf(here, next, ask, plan.liquidation);
        const gone = cancelled(here);
        const size = sizeText(plan.size * BILLIONTH);
        const after = holdingView(plan.after, market, now.nowMs);
        const margin = usdText(toAtoms(plan.after.margin));
        const priced = {
          ...shown, leverage: plan.leverage, spend_usd: usdText(plan.add), size, size_usd: dollarsText(plan.cost), margin_usd: margin, price_usd: priceText(plan.price),
          worst_price_usd: priceText(plan.worstPrice * BILLIONTH), price_limit: "enforced", fees: eachFee(now, { blast: plan.opening.blast + plan.closing.blast, venue: plan.opening.venue + plan.closing.venue }), liquidation: liquidationView(plan.after, market, now.nowMs),
          most_you_can_lose_usd: margin, after, removes: removesView(gone), ...(!isRefused(stop) && stopView(stop)),
          closing: closing({ share_bps: EVERYTHING, profit_usd: signedText(times(plan.profit, market.money.price)), fees_usd: bothFees(plan.closing), stays_usd: usdText(toAtoms(plan.stays)) }),
          opening: { size, size_usd: dollarsText(plan.cost), fees_usd: bothFees(plan.opening) },
          exact: {
            size: String(WHOLE_POSITION), new_size: String(plan.size), worst_price: String(plan.worstPrice), margin: String(plan.add), returns: null, leverage_ratio: String(marginRatio(plan.leverage)), order_type: 1, fee: feeExact(here),
            holds: String(holdsOf(here)), ...exactRemoval(gone),
          },
        } satisfies Priced["shown"];
        if (isRefused(stop)) return { shown: priced, plan: null, refusal: stop, ...NOTHING };
        return {
          shown: priced, refusal: null, spend: plan.add, least: 0n,
          plan: plainPlan({ market: market.refs, account: account.refs, direction: old, size: plan.size, worstPrice: plan.worstPrice, leverage: plan.leverage, holds: holdsOf(here), add: plan.add, stop, fee: here.charged, approveFee: here.approves, ...gone, waits: waitsOf(here) }),
        };
      },
      async build({ sender, signal }, plan) {
        if (!(await stillWaits(plan.market.clearingHouse.objectId, plan.waits, signal))) return { refused: "price_changed" };
        return { transaction: flipTransaction({ sender, ...plan }), ...proofOf(plan.stop) };
      },
    }),
    add_margin: perpAction("add_margin", {
      side: "perp_add_margin", exit: false, plan: marginPlan, price: (caller, ask) => changeMargin(caller, ask.position_id, ask.amount_usd, true),
      build: async ({ sender }, plan) => ({ transaction: addMarginTransaction({ sender, ...plan }) }),
    }),
    remove_margin: perpAction("remove_margin", {
      side: "perp_remove_margin", exit: true, plan: marginPlan, price: (caller, ask) => changeMargin(caller, ask.position_id, ask.amount_usd, false),
      build: async ({ sender }, plan) => ({ transaction: removeMarginTransaction({ sender, ...plan }) }),
    }),
    set_stop: perpAction("set_stop", {
      side: "perp_stop", exit: false, plan: stopPlan,
      async price(caller, ask) {
        // Taking a stop away is a way out too.
        const here = await heldBy(caller, ask.position_id, { leaves: ask.stop_loss_usd === null && ask.take_profit_usd === null });
        if (isPriced(here)) return here;
        const { account, now, waiting, stops, market } = here;
        const held = directionOf(now.holding);
        const stop = stopOf(here, held, ask, liquidationPrice(now.holding, market));
        const shown: Priced["shown"] = { ...seenOf(here), direction: held, ...(!isRefused(stop) && stopView(stop)) };
        if (isRefused(stop)) return { shown, plan: null, refusal: stop, ...NOTHING };
        if (!stop && stops.length === 0) return refuses("already_gone", shown);
        // It would open the position again after the stop.
        if (stop && [...waiting.onChain.values()].some(({ reduceOnly }) => !reduceOnly)) return refuses("order_is_waiting", shown);
        const changes = stop ? stops.find(({ ticket }) => ticket.executors.length === 1 && ticket.executors[0] === stop.executor) : undefined;
        const ticket: Ticket | null = changes && stop ? { id: changes.ticket.id, executor: stop.executor } : null;
        const cancelTickets = stops.filter((each) => each !== changes).map(({ ticket: { id: other } }) => other);
        return {
          shown: { ...shown, fees: stop && feesOfStop(now, stop), removes: { stop: !stop, waiting_orders: 0 }, exact: { ticket_id: ticket?.id ?? null, cancel_tickets: cancelTickets, holds: stop && String(holdsOf(here)), fee: stop && feeExact(here) } },
          refusal: null, ...NOTHING, plan: plainPlan({ account: account.refs, cancelTickets, set: stop && { ticket, stop, market: market.refs, holds: holdsOf(here) } }),
        };
      },
      async build({ sender }, plan) {
        return { transaction: stopTransaction({ sender, ...plan }), ...proofOf(plan.set?.stop ?? null) };
      },
    }),
    withdraw: perpAction("withdraw", {
      side: "perp_withdraw", exit: true, plan: withdrawPlan,
      async price(caller, ask) {
        const account = (await state.accounts(caller.wallet.address, caller.signal)).find(({ accountId }) => accountId === ask.account_id);
        if (!account || account.free === 0n) return refuses("already_gone", { market_id: null });
        const { free: atoms } = account;
        return {
          shown: { market_id: null, returns_usd: usdText(atoms), least_returns_usd: usdText(atoms), exact: { returns: String(atoms) } },
          refusal: null, spend: 0n, least: atoms, plan: plainPlan({ account: account.refs, atoms }),
        };
      },
      build: async ({ sender }, plan) => ({ transaction: withdrawTransaction({ sender, ...plan }) }),
    }),
  });
}
