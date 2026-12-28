import type { Transaction } from "@mysten/sui/transactions";
import { SUI_TYPE_ARG } from "@mysten/sui/utils";

import { call, money, shared, shareMarket, transactionOf, type PerpsMarket } from "./calls.ts";
import { CLOCK, INTEGRATOR_INFO_TYPE, MONEY_PRICE, type SharedRef } from "./contract.ts";
import { stopValues, type StopTicket } from "./stops.ts";

/** One stop that stands on Sui, with everything that running it needs. */
export type StopRun = Readonly<{ market: PerpsMarket; account: SharedRef; ticketId: string; stop: StopTicket }>;

/** What each of the contract's refusals means for a stop. */
export const STOP_ABORTS = { expired: "6200", priceNotReached: "6201", noSuchPosition: "6206", noTicket: "4004" } as const;

/**
 * Runs a ticket when its price is reached, sent and paid by our own address in it. The contract works out the hash from
 * these values and refuses others, so a ticket runs once and as it was signed. The money stays in the person's account.
 */
export function runStopTransaction(ask: StopRun): Transaction {
  const tx = transactionOf(ask.stop.executor);
  const values = stopValues(ask.stop);
  const executor = call(tx, "clearing_house::no_domain_executor", [], []);
  const [, locked, market] = call(tx, "stop_orders::place_stop_order_sltp", money(), [
    shared(tx, ask.market.clearingHouse, true), shared(tx, ask.market.price, false), shared(tx, MONEY_PRICE, false), shared(tx, CLOCK, false),
    tx.pure.id(ask.ticketId), shared(tx, ask.account, true),
    tx.pure.option("u64", values.expires_at_ms), tx.pure.bool(values.is_limit_order), tx.pure.u8(values.trigger_price),
    tx.pure.option("u256", values.stop_loss), tx.pure.option("u256", values.take_profit), tx.pure.bool(values.position_is_short),
    tx.pure.u64(values.size), tx.pure.u64(values.limit_price), tx.pure.u64(values.order_type), tx.pure.vector("u8", ask.stop.salt),
    tx.moveCall({ target: "0x1::option::none", typeArguments: [INTEGRATOR_INFO_TYPE] }), executor,
  ]);
  // Our address pays from its balance, not from coins, so the ticket's SUI goes back there.
  tx.moveCall({ target: "0x2::coin::send_funds", typeArguments: [SUI_TYPE_ARG], arguments: [locked!, tx.pure.address(ask.stop.executor)] });
  shareMarket(tx, market!);
  return tx;
}
