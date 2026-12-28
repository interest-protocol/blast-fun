import type { AppPerpPosition } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { PartlyStopped, StopRecord } from "../../store.ts";
import type { ReadHoldings, VenueHoldings } from "../positions.ts";
import type { AccountOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { marketKey } from "./lists.ts";
import { leverageOf, markPrice, openFunding, type Holding } from "@blast/core/modules/perps/aftermath/numbers.ts";
import { directionOf, MOST_SLIPPAGE_BPS, planClose, removable, toAtoms, unusable, type Now } from "./plans.ts";
import { atomsUp, costText, dollarsText, holdingView, liquidationView, priceText, signedText } from "./shown.ts";
import { chargedFee, nowOf, type AftermathState, type OwnStop } from "./state.ts";

const EVERYTHING = { shareBps: 10_000, slippageBps: MOST_SLIPPAGE_BPS, free: 0n } as const;
/** A part of a close can be anything but all of it. */
const MOST_PART_BPS = 9_999;

export type AftermathHoldingsDependencies = Readonly<{
  state: Pick<AftermathState, "overview">;
  /** What we know about these stops, by the hash on Sui. */
  stopRecords: (hashes: readonly string[]) => Promise<ReadonlyMap<string, StopRecord>>;
  /** Stops of these accounts that ran and left a part of their position. */
  partlyStopped: (accountIds: readonly string[]) => Promise<readonly PartlyStopped[]>;
}>;

/** What a person has at Aftermath, as Sui has it now. Closed-now numbers come from the order book, so they include what a close would move. */
export function readAftermathHoldings({ state, stopRecords, partlyStopped }: AftermathHoldingsDependencies): ReadHoldings {
  return async (owner, signal): Promise<VenueHoldings> => {
    const overview = await state.overview(owner, signal);
    const hashes = overview.flatMap(({ held }) => held.flatMap(({ stops }) => stops.map(({ ticket }) => ticket.hash)));
    const holders = overview.flatMap(({ account, held }) => (held.some(({ position }) => position.base !== 0n) ? [account.accountId] : []));
    const [records, parts] = await Promise.all([hashes.length > 0 ? stopRecords(hashes) : new Map<string, StopRecord>(), holders.length > 0 ? partlyStopped(holders) : []]);
    const read = overview.map(({ account, held, nowMs }) => {
      const each = held.map((one) => {
        const now = nowOf({ ...one, nowMs }, chargedFee(one.fee, false));
        const holding = now.holding!;
        const closed = holding.base === 0n ? null : planClose(now, EVERYTHING);
        const returns = closed && !("refused" in closed) ? closed : null;
        return {
          margin: toAtoms(holding.margin), worth: returns ? returns.returns : toAtoms(holding.margin),
          view: holding.base === 0n ? null : positionView(account, now, holding, {
            funding: openFunding(one.market, one.position, nowMs), stop: one.stops.find(({ stop }) => stop.direction === directionOf(holding)) ?? null, records,
            leftAtMs: parts.find((part) => part.accountId === account.accountId && part.marketId === one.market.marketId && part.direction === directionOf(holding))?.atMs ?? null,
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

/** The worker looks every second. Without news for this long, or without a fresh price, nobody would run the stop. */
const UNWATCHED_AFTER_MS = 10_000;
/** A stop that is still there this long after its price was reached is late. */
const LATE_AFTER_MS = 10_000;

export function stopView({ ticket, stop, feeRefused }: OwnStop, record: StopRecord | undefined, priced: boolean, nowMs: number): NonNullable<AppPerpPosition["stop"]> {
  const [expiresAtMs, reachedAtMs, problem] = [Number(stop.expiresAtMs), record?.reachedAtMs ?? null, feeRefused ? "refused" as const : record?.problem ?? null];
  const status = () => {
    if (expiresAtMs <= nowMs) return "ended";
    if (feeRefused) return "failed";
    if (!priced || nowMs - (record?.watchedAtMs ?? 0) > UNWATCHED_AFTER_MS) return "not_watching";
    if (reachedAtMs === null) return "watching";
    if (problem !== null) return "failed";
    return nowMs - reachedAtMs > LATE_AFTER_MS ? "late" : "running";
  };
  return { ticket_id: ticket.id, made_in: record?.madeIn ?? null, status: status(), expires_at_ms: expiresAtMs, reached_at_ms: reachedAtMs, problem };
}

function positionView(account: AccountOnChain, now: Now, holding: Holding, { funding, stop, records, leftAtMs, ifClosed }: Readonly<{
  funding: bigint; stop: OwnStop | null; records: ReadonlyMap<string, StopRecord>; leftAtMs: number | null; ifClosed: AppPerpPosition["if_closed_now"];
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
    stop: stop && stopView(stop, records.get(stop.ticket.hash), usable, nowMs), stop_left_part_at_ms: stop ? null : leftAtMs,
    force_close_at_ms: null, pending: null, as_of_ms: nowMs,
  };
}
