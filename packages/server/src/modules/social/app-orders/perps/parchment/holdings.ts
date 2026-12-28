import { usdText } from "../../amounts.ts";
import type { ReadHoldings } from "../positions.ts";
import { costText, priceText } from "../aftermath/shown.ts";
import { holdingView, liquidationView, marketKey, positionKey, signedUsd } from "./actions.ts";
import type { HeldPosition, Parchment } from "./venue.ts";

const worthOf = ({ ifClosedNow, margin }: HeldPosition) => ifClosedNow?.returns ?? margin;

/** What a person has at Parchment. The accounts come from Sui, the positions from Parchment's service. */
export function readParchmentHoldings(parchment: Pick<Parchment, "accounts" | "positions" | "money">, now: () => number = Date.now): ReadHoldings {
  return async (owner, signal) => {
    const accounts = await parchment.accounts(owner, signal);
    if (accounts.length === 0) return { accounts: [], positions: [] };
    const [positions, money] = await Promise.all([parchment.positions(owner), parchment.money(owner)]);
    return {
      accounts: accounts.map(({ accountId, capId, account }, index) => {
        const mine = positions.filter((position) => position.accountId === accountId);
        const sum = (of: (position: HeldPosition) => bigint) => mine.reduce((total, position) => total + of(position), 0n);
        // The app makes one account. The money of all of them stands at the first.
        const [free, waiting] = index === 0 ? [money.free, money.waiting] : [0n, 0n];
        return { account: { accountId, keyId: capId, number: null, initialSharedVersion: String(account.initialSharedVersion) }, free, waiting, held: sum(({ margin }) => margin), worth: free + waiting + sum(worthOf) };
      }),
      positions: positions.map((position) => {
        const { ifClosedNow: closed, margin, closing, priceWad } = position;
        const { size_usd, size, margin_usd, entry_price_usd } = holdingView(position);
        return {
          position_id: positionKey(position.positionId), market_id: marketKey(position.market.objectId), direction: position.isLong ? "long" : "short", opened_at_ms: position.openedAtMs,
          size_usd, size, margin_usd, leverage: position.leverage, entry_price_usd, price_usd: priceWad === null ? null : priceText(priceWad),
          if_closed_now: closed && { profit_usd: signedUsd(closed.returns - margin), returns_usd: usdText(closed.returns), fees_usd: costText(closed.venueFees + closed.blastFee) },
          funding_usd: null, liquidation: position.liquidationDistanceBps === null ? null : liquidationView(position.liquidationWad, position.liquidationDistanceBps),
          can_increase: !closing, can_add_margin: false, max_remove_margin_usd: "0.00", max_close_part_bps: closing ? 0 : position.maxClosePartBps, reductions: [],
          stop_loss_usd: null, take_profit_usd: null, stop: null, stop_left_part_at_ms: null, force_close_at_ms: position.closesAtMs, pending: closing ? "close" : null, as_of_ms: position.priceAtMs ?? now(),
        } as const;
      }),
    };
  };
}
