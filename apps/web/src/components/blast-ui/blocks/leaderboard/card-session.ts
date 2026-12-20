import { createContext, useContext } from "react";
import type { SalePoint } from "../profile/sale-trace.ts";
import type { Player, AccountPlayer } from "./scores";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";

type ReadSaleHour = (coin: string, end: number, signal: AbortSignal) => Promise<readonly SalePoint[] | null>;
export const SaleHourContext = createContext<ReadSaleHour | null>(null);

type ShareAccount = {
  account_id: string;
  callsign?: string | null;
  wallets: readonly { address: string }[];
};
export const TradeOwnerContext = createContext<ShareAccount | null>(null);

export type CardOwner = Player | Pick<AccountPlayer, "callsign" | "wallet" | "avatarUrl" | "rank" | "pnlUsd">;

/** Publishing is owner-only. Anyone may save an attributed public receipt. */
export function useTradeOwner(p: CardOwner, t: SmartMoneyFill) {
  const account = useContext(TradeOwnerContext);
  if (!account) return null;
  if (p.wallet === null)
    return account.callsign === p.callsign &&
      t.wallet === null &&
      t.callsign === p.callsign
      ? account.account_id
      : null;
  if (
    !/^0x[0-9a-f]{64}$/.test(p.wallet) ||
    t.wallet !== p.wallet ||
    !account.wallets.some((w) => w.address === p.wallet)
  )
    return null;
  return account.account_id;
}
