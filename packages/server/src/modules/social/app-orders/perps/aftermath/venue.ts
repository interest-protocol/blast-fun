import type { PerpVenue } from "../actions.ts";
import { feeInList, nowOf } from "./state.ts";
import { createAftermathTradeActions, type AftermathTradeDependencies } from "./trade-actions.ts";
import { createWaitingActions, type WaitingActionDependencies } from "./waiting-actions.ts";
import { clientNumber } from "./waiting-orders.ts";
import { planHolding } from "./waiting-state.ts";

export type AftermathVenueDependencies = AftermathTradeDependencies & Readonly<{
  settings: WaitingActionDependencies["settings"];
  /** A person's limit orders with the margin that each one put in, in USDC atoms. */
  limitOrdersOf: (accountId: string) => Promise<readonly Readonly<{ orderId: string; spend: bigint }>[]>;
}>;

/** Everything a person can do at Aftermath, over one reading of Sui. */
export function createAftermathVenue({ settings, limitOrdersOf, ...trades }: AftermathVenueDependencies): PerpVenue {
  const waiting = createWaitingActions({
    settings,
    async read({ accountId, wallet, listedFee, signal }, marketId, number) {
      const [here, orders] = await Promise.all([trades.state.read(wallet.address, marketId, number, signal), limitOrdersOf(accountId)]);
      if (here === "changing") return { code: "account_changing" };
      if (here === null) return { code: "market_closed" };
      const { market, account, position, stops, nowMs, waiting: { pending, onChain } } = here;
      const margins = new Map(orders.map(({ orderId, spend }) => [String(clientNumber(orderId)), spend]));
      const held = position && planHolding(market, position, { account: account!.number, pending, onChain, marginOf: (clientId) => margins.get(clientId) ?? null, tickets: stops.map(({ ticket }) => ticket.id), nowMs });
      if (position && !held) return { code: "account_changing" };
      const fee = feeInList(here.fee, listedFee);
      return { now: nowOf(here, fee?.partner ?? null), held, account: account?.refs ?? null, fee };
    },
  });
  return Object.freeze({
    actions: { ...createAftermathTradeActions(trades), ...waiting },
    async accounts(owner, signal) {
      return (await trades.state.accounts(owner, signal)).map(({ accountId, capId, number, refs }) => ({ accountId, keyId: capId, number: String(number), initialSharedVersion: refs.account.initialSharedVersion }));
    },
  });
}
