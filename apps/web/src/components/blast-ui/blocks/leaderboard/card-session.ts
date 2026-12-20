import { createContext, useContext } from "react";
import type { SalePoint } from "../profile/sale-trace.ts";
import { isAccount, type Owner } from "./scores";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";

type ReadSaleHour = (coin: string, end: number, signal: AbortSignal) => Promise<readonly SalePoint[] | null>;
export const SaleHourContext = createContext<ReadSaleHour | null>(null);

type ShareAccount = {
  account_id: string;
  callsign?: string | null;
  wallets: readonly { address: string }[];
};
export const TradeOwnerContext = createContext<ShareAccount | null>(null);

/** The signed-in account's id when this trade is its own to export. */
export function useTradeOwner(p: Owner, t: SmartMoneyFill) {
  const account = useContext(TradeOwnerContext);
  if (!account) return null;
  if (isAccount(p))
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
