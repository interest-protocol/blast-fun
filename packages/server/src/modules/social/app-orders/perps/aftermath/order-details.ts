import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction } from "@mysten/sui/transactions";

import { call, money, shared } from "@blast/core/modules/perps/aftermath/calls.ts";
import type { SharedRef } from "@blast/core/modules/perps/aftermath/contract.ts";
import { waitingOrderId, type OrderOnChain } from "./lists.ts";

const order = bcs.option(bcs.struct("Order", {
  account_id: bcs.u64(), size: bcs.u64(), reduce_only: bcs.bool(), expiration_timestamp_ms: bcs.option(bcs.u64()),
  integrator_info: bcs.option(bcs.struct("IntegratorInfo", { integrator_id: bcs.u32(), fee: bcs.u32() })), client_order_id: bcs.option(bcs.u64()),
}));

export type OrdersOfMarket = Readonly<{ marketId: string; clearingHouse: SharedRef; numbers: readonly bigint[] }>;

/** Aftermath's service leaves out when an order ends and whether it only reduces, so one simulated call asks the book itself. */
export async function readOrderDetails(client: ClientWithCoreApi, markets: readonly OrdersOfMarket[], signal?: AbortSignal): Promise<ReadonlyMap<string, OrderOnChain>> {
  const asked: { id: string; at: number }[] = [];
  const tx = new Transaction();
  let commands = 0;
  for (const { marketId, clearingHouse, numbers } of markets) {
    if (numbers.length === 0) continue;
    const book = call(tx, "clearing_house::orderbook", money(), [shared(tx, clearingHouse, false)]);
    commands += 1;
    for (const number of numbers) {
      call(tx, "orderbook::get_order", [], [book, tx.pure.u128(number)]);
      asked.push({ id: waitingOrderId(marketId, number), at: commands });
      commands += 1;
    }
  }
  if (asked.length === 0) return new Map();
  tx.setSender("0x0");
  tx.setGasPrice(1_000);
  tx.setGasBudget(5_000_000_000);
  tx.setGasPayment([]);
  tx.setExpiration({ None: true });
  const answer = await client.core.simulateTransaction({ transaction: await tx.build(), include: { commandResults: true }, checksEnabled: false, signal });
  if (answer.$kind !== "Transaction") throw new Error("The waiting orders could not be read from Sui.");
  return new Map(asked.flatMap(({ id, at }) => {
    const bytes = answer.commandResults[at]?.returnValues[0]?.bcs;
    if (!bytes) throw new Error("Sui's answer misses a waiting order.");
    const found = order.parse(bytes);
    return found ? [[id, {
      account: BigInt(found.account_id), left: BigInt(found.size), reduceOnly: found.reduce_only, clientId: found.client_order_id, expiresAtMs: found.expiration_timestamp_ms === null ? null : Number(found.expiration_timestamp_ms),
    }] as const] : [];
  }));
}
