import { z } from "zod";

import type { AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";
import type { AppPerpHolding, AppPerpRefusal, AppPerpShown } from "@blast/core/modules/social/contracts/app-perps.ts";

import { usdAtoms, usdText } from "../../amounts.ts";
import { perpAction, plainPlan, type PerpBuildRefused, type PerpCaller, type PerpPlan, type PerpPriced, type PerpVenue } from "../actions.ts";
import { billionthsText, costText, priceText } from "../aftermath/shown.ts";
import { MARKETS } from "./contracts.ts";
import type { HeldPosition, OpenPlan, OpenQuote, Parchment, Refusal, Refused } from "./venue.ts";

/** What a person can do at Parchment, for the shared orders. A sent trade is a request that Parchment fills in a transaction of its own. */

const NOTHING = { spend: 0n, least: 0n } as const;
const PARCHMENT = "parchment:";

const whole = z.string().regex(/^\d{1,39}$/).transform(BigInt);
const id = z.string().regex(/^0x[0-9a-f]{64}$/);
const market = id.transform((objectId, context) => {
  const known = MARKETS.find((each) => each.objectId === objectId);
  if (known) return known;
  context.addIssue({ code: "custom", message: "not a market of ours" });
  return z.NEVER;
});
const openPlan = z.object({
  open: z.object({
    market, isLong: z.boolean(), leverage: whole, marginAtoms: whole, depositAtoms: whole, execFeeAtoms: whole, builder: z.object({ id: z.number(), feeBps: z.number() }).nullable(),
  }),
  size: whole, accountId: id.nullable(),
});
const closePlan = z.object({ close: z.object({ market, positionId: whole, shareBps: z.number().int(), execFeeAtoms: whole }), accountId: id, isLong: z.boolean() });
const withdrawPlan = z.object({ accountId: id, atoms: whole });

const REFUSALS: Readonly<Record<Refusal, AppPerpRefusal["code"]>> = {
  off: "perps_off", app_update_needed: "app_update_needed", market_unknown: "market_closed", market_paused: "market_closed", market_closed: "market_closed", price_stale: "price_stale",
  leverage: "perps_leverage", too_small: "too_small", too_large: "too_large", market_full: "market_full", no_position: "already_gone", position_pending: "position_pending", min_hold: "min_hold",
  part_too_large: "part_too_large", part_too_small: "part_too_small", no_account: "already_gone", nothing_to_return: "already_gone", no_order: "already_gone", order_ended: "already_gone",
  too_early: "position_pending", quote_changed: "account_changing",
};
/** Why a plan can't be built any more. A new price then says what is wrong. */
const STOPS: Readonly<Partial<Record<Refusal, AppStopReason>>> = { no_account: "balance_changed", nothing_to_return: "balance_changed", no_order: "expired", order_ended: "expired", too_early: "expired" };

type Priced = PerpPriced<PerpPlan>;
type Shown = Priced["shown"];
const isRefused = <Value extends object>(answer: Value | Refused): answer is Refused => "refused" in answer;
const stopped = ({ refused }: Refused): PerpBuildRefused => ({ refused: STOPS[refused] ?? "price_changed" });
const refuses = ({ refused, least, most, maxSize, limits }: Refused, shown: Shown): Priced =>
  ({ shown, plan: null, refusal: { code: REFUSALS[refused], ...limits, ...(least !== undefined && { least_usd: costText(least) }), ...(most !== undefined && { most_usd: usdText(most) }), ...(maxSize !== undefined && { max_size_usd: usdText(maxSize) }) }, ...NOTHING });

export const marketKey = (objectId: string) => `${PARCHMENT}${objectId}`;
export const positionKey = (positionId: bigint) => `${PARCHMENT}${positionId}`;
const own = (key: string) => (key.startsWith(PARCHMENT) ? key.slice(PARCHMENT.length) : null);
/** The coins behind a size in dollars. */
export const coins = (size: bigint, priceWad: bigint) => billionthsText(size * 10n ** 21n / priceWad);
export const signedUsd = (atoms: bigint) => (atoms < 0n ? `-${costText(-atoms)}` : usdText(atoms));

type Held = Readonly<{ margin: bigint; size: bigint; entryWad: bigint; liquidationWad: bigint }>;
export const holdingView = ({ margin, size, entryWad, liquidationWad }: Held): AppPerpHolding =>
  ({ margin_usd: usdText(margin), size_usd: usdText(size), size: coins(size, entryWad), entry_price_usd: priceText(entryWad), liquidation_price_usd: priceText(liquidationWad) });
/** Set when the position opens, and it takes all of the margin. */
export const liquidationView = (priceWad: bigint, distanceBps: number): AppPerpShown["liquidation"] => ({ price_usd: priceText(priceWad), distance_bps: distanceBps, compared_with: "price", fixed: true, takes: "all" });
const feesView = (venue: bigint, blast: bigint, bps: number): AppPerpShown["fees"] =>
  ({ blast: { on: bps > 0, usd: costText(blast), bps, of: "profit" }, venue: { usd: costText(venue) }, moving: null, network: { usd: "0.00", payer: "blast" } });

export function createParchmentVenue(parchment: Parchment): PerpVenue {
  async function heldBy({ wallet }: PerpCaller, positionKeyText: string): Promise<HeldPosition | null> {
    const wanted = own(positionKeyText);
    return wanted === null ? null : (await parchment.positions(wallet.address)).find(({ positionId }) => String(positionId) === wanted) ?? null;
  }

  function openShown({ open, accountId, priceWad, margin, size, spend, maxSize, liquidation, mostReturned }: OpenQuote): Shown {
    return {
      market_id: marketKey(open.market.objectId), direction: open.isLong ? "long" : "short", leverage: Number(open.leverage), spend_usd: usdText(spend), margin_usd: usdText(margin),
      size_usd: usdText(size), max_size_usd: usdText(maxSize), size: coins(size, priceWad), price_usd: priceText(priceWad), price_limit: "none", fees: feesView(spend - margin, 0n, open.builder?.feeBps ?? 0),
      liquidation: liquidationView(liquidation.priceWad, liquidation.distanceBps), most_you_can_lose_usd: usdText(spend), max_payout_usd: usdText(mostReturned),
      after: holdingView({ margin, size, entryWad: priceWad, liquidationWad: liquidation.priceWad }), setup_needed: accountId === null, allows_fee_bps: open.builder?.feeBps ?? null,
      exact: { account_id: accountId, deposit: String(open.depositAtoms), margin: String(open.marginAtoms), returns: null, leverage: String(open.leverage), request_fee: String(open.execFeeAtoms),
        fee: open.builder && { partner: open.builder.id, bps: open.builder.feeBps, allows: open.builder.feeBps } },
    };
  }
  type OpenAsk = Readonly<{ marketId: string; accountId: string | null; isLong: boolean; leverage: number; spend: string }>;
  async function priceOpen({ wallet, listedFee, signal }: PerpCaller, { marketId, accountId, isLong, leverage, spend }: OpenAsk, more: Partial<Shown> = {}): Promise<Priced> {
    const quote = await parchment.quoteOpen({ owner: wallet.address, accountId, marketId, isLong, leverage, spend: usdAtoms(spend) ?? 0n, listedFee }, signal);
    if (isRefused(quote)) return refuses(quote, { market_id: marketKey(marketId), direction: isLong ? "long" : "short", leverage, ...more });
    const { open, size } = quote;
    return { shown: { ...openShown(quote), ...more }, refusal: null, spend: quote.spend, least: 0n, plan: plainPlan({ open: { ...open, market: open.market.objectId }, size, accountId: quote.accountId }) };
  }
  const opens = {
    exit: false, plan: openPlan,
    async build({ sender, signal }: Readonly<{ sender: string; signal: AbortSignal }>, plan: OpenPlan) {
      const transaction = await parchment.buildOpen(sender, plan, signal);
      return isRefused(transaction) ? stopped(transaction) : { transaction };
    },
  };

  return Object.freeze({
    actions: {
      open: perpAction("open", {
        ...opens, side: "perp_open",
        async price(caller, ask) {
          const shown = { market_id: ask.market_id, direction: ask.direction };
          if (ask.stop_loss_usd != null || ask.take_profit_usd != null) return { shown, plan: null, refusal: { code: "stop_off" }, ...NOTHING };
          return priceOpen(caller, { marketId: own(ask.market_id) ?? "", accountId: null, isLong: ask.direction === "long", leverage: ask.leverage, spend: ask.spend_usd });
        },
      }),
      /** Nothing can be added to a position here. This opens a second one beside it, with its own margin and liquidation price. */
      increase: perpAction("increase", {
        ...opens, side: "perp_increase",
        async price(caller, ask) {
          const held = await heldBy(caller, ask.position_id);
          if (!held || held.closing) return refuses({ refused: held ? "position_pending" : "no_position" }, { market_id: held && marketKey(held.market.objectId), position_id: ask.position_id });
          const { market: { objectId }, accountId, isLong, leverage } = held;
          return priceOpen(caller, { marketId: objectId, accountId, isLong, leverage, spend: ask.spend_usd }, { position_id: ask.position_id });
        },
      }),
      close: perpAction("close", {
        side: "perp_close", exit: true, plan: closePlan,
        async price(caller, ask) {
          const wanted = own(ask.position_id);
          const quote = wanted === null ? { refused: "no_position" } as const : await parchment.quoteClose(caller.wallet.address, BigInt(wanted), ask.share_bps);
          if (isRefused(quote)) return refuses(quote, { market_id: null, position_id: ask.position_id });
          const { close, accountId, isLong, before, margin, size, priceWad, result } = quote;
          const rest = margin === before.margin ? null : { ...before, margin: before.margin - margin, size: before.size - size };
          return {
            shown: {
              market_id: marketKey(before.market.objectId), position_id: ask.position_id, direction: isLong ? "long" : "short", leverage: before.leverage, size_usd: usdText(size), size: coins(size, before.entryWad),
              price_usd: priceText(priceWad), price_limit: "none", fees: result && feesView(result.venueFees, result.blastFee, Number(quote.blastFeeBps)),
              before: holdingView(before), after: rest && holdingView(rest), liquidation: rest && liquidationView(before.liquidationWad, before.liquidationDistanceBps ?? 0),
              closing: {
                share_bps: ask.share_bps, returns_usd: result && usdText(result.returns), least_returns_usd: null, profit_usd: result && signedUsd(result.returns - margin - (result.liquidated ? close.execFeeAtoms : 0n)),
                fees_usd: result && costText(result.venueFees + result.blastFee), stays_usd: null, may_close_all: quote.mayCloseAll,
              },
              exact: { account_id: accountId, position: String(close.positionId), share_bps: String(close.shareBps), margin: null, returns: null, request_fee: String(close.execFeeAtoms) },
            },
            refusal: null, ...NOTHING, plan: plainPlan({ close: { ...close, market: close.market.objectId }, accountId, isLong }),
          };
        },
        async build({ sender, signal }, plan) {
          const transaction = await parchment.buildClose(sender, plan, signal);
          return isRefused(transaction) ? stopped(transaction) : { transaction };
        },
      }),
      withdraw: perpAction("withdraw", {
        side: "perp_withdraw", exit: true, plan: withdrawPlan,
        async price({ wallet, signal }, ask) {
          const quote = await parchment.quoteWithdraw(wallet.address, ask.account_id, signal);
          if (isRefused(quote)) return refuses(quote, { market_id: null });
          const returns = usdText(quote.atoms);
          return {
            shown: { market_id: null, returns_usd: returns, least_returns_usd: returns, exact: { account_id: quote.accountId, returns: String(quote.atoms) } },
            refusal: null, spend: 0n, least: quote.atoms, plan: plainPlan(quote),
          };
        },
        async build({ sender, signal }, plan) {
          const transaction = await parchment.buildWithdraw(sender, plan, signal);
          return isRefused(transaction) ? stopped(transaction) : { transaction };
        },
      }),
    },
    accounts: async (owner, signal) =>
      (await parchment.accounts(owner, signal)).map(({ accountId, capId, account }) => ({ accountId, keyId: capId, number: null, initialSharedVersion: String(account.initialSharedVersion) })),
    requests: {
      async end(digest, takeBack, signal) {
        const ended = await parchment.orderEnd(digest, signal, takeBack);
        if (!ended) return null;
        const { end, kind, positionId, paid, refund, takenBack } = ended;
        // After `session_closed` the position is still there, until Parchment closes it.
        const filled = end === "filled" || end === "liquidated" || end === "gone";
        return {
          end: filled ? "filled" : takenBack ? "taken_back" : "not_filled", positionId: filled || kind === "close" ? positionKey(positionId) : null,
          closing: paid && { profit_usd: signedUsd(paid.profit), returns_usd: usdText(paid.returns), waiting_payout_usd: usdText(paid.waiting) }, returnedUsd: filled ? null : usdText(refund),
        };
      },
      takeBackFromMs: (digest, signal) => parchment.takeBackFromMs(digest, signal).catch(() => null),
      async buildTakeBack({ sender, digest, signal }) {
        const transaction = await parchment.buildCancel(sender, digest, signal);
        return isRefused(transaction) ? stopped(transaction) : { transaction };
      },
      async buildReturn({ sender, digest, signal }) {
        const plan = await parchment.quoteReturn(sender, digest, signal);
        if (isRefused(plan)) return stopped(plan);
        const transaction = await parchment.buildWithdraw(sender, plan, signal);
        return isRefused(transaction) ? stopped(transaction) : { transaction, atoms: plan.atoms };
      },
    },
  });
}
