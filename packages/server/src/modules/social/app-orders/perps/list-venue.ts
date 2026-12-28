import { LRUCache } from "lru-cache";

import type { SocialRequestContext } from "../../route-kit/route.ts";
import { createReadCache } from "../../read-cache.ts";
import type { AftermathApi } from "./aftermath/api.ts";
import { accountInUse } from "@blast/core/modules/perps/aftermath/chain.ts";
import type { AftermathState } from "./aftermath/state.ts";
import type { PerpsVenue } from "./list-routes.ts";

/** A market's name and its place on Sui never change. */
const MARKETS_MS = 3_600_000;
/** The account in use changes only when its owner lets somebody else trade with it, on another site. */
const ACCOUNT_MS = 60_000;

export type ListVenueDependencies = Readonly<{
  api: AftermathApi;
  state: Pick<AftermathState, "markets" | "accounts">;
  orderDetails: PerpsVenue["orderDetails"];
  /** The caller's own Sui wallet, or null before there is one. */
  addressOf: (context: SocialRequestContext) => Promise<string | null>;
  limitOrdersOf: (accountId: string) => Promise<readonly Readonly<{ orderId: string }>[]>;
}>;

/** Where the lists read: the account that new positions go to, and the app's own markets. */
export function createListVenue({ api, state, orderDetails, addressOf, limitOrdersOf }: ListVenueDependencies): PerpsVenue {
  const markets = createReadCache<Awaited<ReturnType<AftermathState["markets"]>>>(MARKETS_MS, 1);
  const accounts = new LRUCache<string, bigint>({ max: 10_000, ttl: ACCOUNT_MS });
  return Object.freeze({
    api, orderDetails,
    async accountOf(context) {
      const address = await addressOf(context);
      if (address === null) return null;
      const known = accounts.get(address);
      if (known !== undefined) return known;
      const number = accountInUse(await state.accounts(address, context.request.signal))?.number ?? null;
      // A person without one may make it a second later, so that is asked again.
      if (number !== null) accounts.set(address, number);
      return number;
    },
    async market(marketId) {
      const found = (await markets.read("all", state.markets)).find((each) => each.marketId === marketId);
      return found ? { symbol: found.symbol, clearingHouse: found.refs.clearingHouse } : null;
    },
    limitOrderIds: async (context) => (await limitOrdersOf(context.account!.account_id)).map(({ orderId }) => orderId),
  });
}
