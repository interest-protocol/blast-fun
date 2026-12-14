import { createContext, useContext } from "react";
import type { Player } from "./scores";
import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";

type ShareAccount = {
  account_id: string;
  wallets: readonly { address: string }[];
};
export const TradeOwnerContext = createContext<ShareAccount | null>(null);

export function useTradeOwner(p: Player, t: SmartMoneyFill) {
  const account = useContext(TradeOwnerContext);
  if (
    !account ||
    !/^0x[0-9a-f]{64}$/.test(p.wallet) ||
    t.wallet !== p.wallet ||
    !account.wallets.some((w) => w.address === p.wallet)
  )
    return null;
  return account.account_id;
}
