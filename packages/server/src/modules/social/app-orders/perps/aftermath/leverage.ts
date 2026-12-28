import type { Transaction } from "@mysten/sui/transactions";

import { allocate, assertPosition, deallocate, deposit, held, setLeverage, shared, transactionOf, withdrawn, type PerpsAccount, type PerpsMarket } from "@blast/core/modules/perps/aftermath/calls.ts";

export type LeverageChange = Readonly<{
  sender: string; market: PerpsMarket; account: PerpsAccount; leverage: number;
  /** The position on the screen, in billionths, below zero for a short. Another one needs another amount. */
  holds: bigint;
  /** USDC atoms from the wallet that a lower leverage needs as margin. Zero when it needs none. */
  spend: bigint;
  /** USDC atoms that a higher leverage frees and the person takes out. The contract refuses more than that. */
  returns: bigint;
}>;

/** Changes the leverage of an open position, which its market's waiting orders share. */
export function leverageTransaction(ask: LeverageChange): Transaction {
  if (ask.spend > 0n && ask.returns > 0n) throw new RangeError("Money goes in or comes out, not both.");
  const tx = transactionOf(ask.sender);
  const own = held(tx, ask.account);
  const clearingHouse = shared(tx, ask.market.clearingHouse, true);
  assertPosition(tx, clearingHouse, own, ask.holds);
  if (ask.spend > 0n) {
    deposit(tx, own, ask.spend);
    allocate(tx, clearingHouse, own, ask.spend);
  }
  setLeverage(tx, clearingHouse, own, ask.leverage);
  if (ask.returns > 0n) {
    deallocate(tx, ask.market, clearingHouse, own, ask.returns);
    tx.transferObjects([withdrawn(tx, own, tx.pure.u64(ask.returns))], ask.sender);
  }
  return tx;
}
