import type { AppPerpPosition } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { ReadHoldings, VenueHoldings } from "../positions.ts";
import type { AccountOnChain } from "./chain.ts";
import { marketKey } from "./lists.ts";
import { leverageOf, markPrice, openFunding, type Holding } from "./numbers.ts";
import { directionOf, MOST_SLIPPAGE_BPS, planClose, removable, toAtoms, unusable, type Now } from "./plans.ts";
import { atomsUp, costText, dollarsText, holdingView, liquidationView, priceText, signedText } from "./shown.ts";
import { nowOf, type AftermathState, type OwnStop } from "./state.ts";

const EVERYTHING = { shareBps: 10_000, slippageBps: MOST_SLIPPAGE_BPS, free: 0n } as const;
/** A part of a close can be anything but all of it. */
const MOST_PART_BPS = 9_999;

export type AftermathHoldingsDependencies = Readonly<{
  state: Pick<AftermathState, "overview">;
  /** The transactions that made these stops, by the hash on Sui. */
  stopTransactions: (hashes: readonly string[]) => Promise<ReadonlyMap<string, string>>;
}>;

/** What a person has at Aftermath, as Sui has it now. Closed-now numbers come from the order book, so they include what a close would move. */
export function readAftermathHoldings({ state, stopTransactions }: AftermathHoldingsDependencies): ReadHoldings {
  return async (owner, signal): Promise<VenueHoldings> => {
    const overview = await state.overview(owner, signal);
    const hashes = overview.flatMap(({ held }) => held.flatMap(({ stops }) => stops.map(({ ticket }) => ticket.hash)));
    const madeIn = hashes.length > 0 ? await stopTransactions(hashes) : new Map<string, string>();
    const read = overview.map(({ account, held, nowMs }) => {
      const each = held.map((one) => {
        const now = nowOf({ ...one, nowMs });
        const holding = now.holding!;
        const closed = holding.base === 0n ? null : planClose(now, EVERYTHING);
        const returns = closed && !("refused" in closed) ? closed : null;
        return {
          margin: toAtoms(holding.margin), worth: returns ? returns.returns : toAtoms(holding.margin),
          view: holding.base === 0n ? null : positionView(account, now, holding, {
            funding: openFunding(one.market, one.position, nowMs), stop: one.stops[0] ?? null, madeIn,
            ifClosed: returns && { profit_usd: signedText(returns.profit), returns_usd: dollarsText(returns.returns * 10n ** 12n), fees_usd: costText(atomsUp(returns.fees.blast + returns.fees.venue)) },
          }),
        };
      });
      const sum = (of: "margin" | "worth") => each.reduce((total, one) => total + one[of], 0n);
      return {
        account: { account: { accountId: account.accountId, keyId: account.capId, number: String(account.number), initialSharedVersion: account.refs.account.initialSharedVersion }, free: account.free, held: sum("margin"), waiting: 0n, worth: account.free + sum("worth") },
        positions: each.flatMap(({ view }) => (view ? [view] : [])),
      };
    });
    return { accounts: read.map(({ account }) => account), positions: read.flatMap(({ positions }) => positions) };
  };
}

function positionView(account: AccountOnChain, now: Now, holding: Holding, { funding, stop, madeIn, ifClosed }: Readonly<{
  funding: bigint; stop: OwnStop | null; madeIn: ReadonlyMap<string, string>; ifClosed: AppPerpPosition["if_closed_now"];
}>): AppPerpPosition {
  const { market, nowMs } = now;
  const usable = unusable(now, nowMs) === null;
  const { margin_usd, size_usd, size, entry_price_usd } = holdingView(holding, market, nowMs)!;
  const wadText = (value: bigint | null) => (value === null ? null : priceText(value));
  return {
    position_id: `aftermath:${account.number}:${market.marketId}`, market_id: marketKey(market.marketId), direction: directionOf(holding),
    // Sui keeps no time for it.
    opened_at_ms: null,
    size_usd, size, margin_usd, leverage: leverageOf(holding.ratio), entry_price_usd, price_usd: usable ? priceText(markPrice(market, nowMs)) : null,
    if_closed_now: ifClosed, funding_usd: signedText(funding), liquidation: usable ? liquidationView(holding, market, nowMs) : null,
    can_increase: market.paused === 0, can_add_margin: market.paused === 0, max_remove_margin_usd: usable ? dollarsText(removable(now) * 10n ** 12n) : "0.00", max_close_part_bps: MOST_PART_BPS,
    reductions: [],
    stop_loss_usd: wadText(stop?.stop.stopLoss ?? null), take_profit_usd: wadText(stop?.stop.takeProfit ?? null),
    stop: stop && {
      ticket_id: stop.ticket.id, made_in: madeIn.get(stop.ticket.hash) ?? null, status: Number(stop.stop.expiresAtMs) <= nowMs ? "ended" : "not_watching",
      expires_at_ms: Number(stop.stop.expiresAtMs), reached_at_ms: null, problem: null,
    },
    force_close_at_ms: null, pending: null, as_of_ms: nowMs,
  };
}
