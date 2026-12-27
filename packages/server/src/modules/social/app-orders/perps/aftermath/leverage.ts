import type { Transaction } from "@mysten/sui/transactions";

import { allocate, deposit, held, setLeverage, shared, transactionOf, type PerpsAccount, type PerpsMarket } from "./calls.ts";

export type LeverageChange = Readonly<{
  sender: string; market: PerpsMarket; account: PerpsAccount; leverage: number;
  /** USDC atoms from the wallet that a lower leverage needs as margin. Zero when it needs none. */
  spend: bigint;
}>;

/** Changes the leverage of an open position, which its market's waiting orders share. A higher one moves no money. */
export function leverageTransaction(ask: LeverageChange): Transaction {
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  if (ask.spend > 0n) {
    deposit(tx, own, ask.spend);
    allocate(tx, clearingHouse, own, ask.spend);
  }
  setLeverage(tx, clearingHouse, own, { leverage: ask.leverage, firstTime: false });
  return tx;
}
