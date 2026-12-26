/*
 * What was typed on a page whose forms come and go (the Trade page's Swap, Limit and DCA): one amount per coin, side
 * and coin it is paid in, so a number typed in SUI is never read as USDC. One store belongs to one wallet.
 */
import { normalizeStructTag } from "@mysten/sui/utils";

import type { WalletCoinView } from "../coins/coin-model.ts";
import type { TradeAmount } from "./trade-ticket.ts";

export type KeptAmount = Readonly<{
  /** The coin last paid with; null before the first amount or pick. */
  pay: () => WalletCoinView | null;
  read: (payType: string) => TradeAmount | null;
  write: (pay: WalletCoinView, amount: TradeAmount) => void;
}>;

export type KeptAmounts = Readonly<{
  /** The amount for buying or selling one coin. */
  at: (coinType: string, side: "buy" | "sell") => KeptAmount;
}>;

export function createKeptAmounts(): KeptAmounts {
  const amounts = new Map<string, TradeAmount>();
  const paid = new Map<string, WalletCoinView>();
  return {
    at(coinType, side) {
      const place = `${side} ${normalizeStructTag(coinType)}`;
      const inCoin = (payType: string) => `${place} ${normalizeStructTag(payType)}`;
      return {
        pay: () => paid.get(place) ?? null,
        read: (payType) => amounts.get(inCoin(payType)) ?? null,
        write(pay, amount) {
          paid.set(place, pay);
          amounts.set(inCoin(pay.coinType), amount);
        },
      };
    },
  };
}
