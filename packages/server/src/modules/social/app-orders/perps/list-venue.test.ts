import assert from "node:assert/strict";
import test from "node:test";

import type { SocialRequestContext } from "../../route-kit/route.ts";
import type { AftermathApi } from "./aftermath/api.ts";
import type { AccountOnChain, MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { createListVenue } from "./list-venue.ts";

const context = { request: new Request("https://blast.fun/"), account: { account_id: "me" } } as unknown as SocialRequestContext;
const account = (number: bigint, assisted = false) => ({ number, assisted }) as AccountOnChain;
const clearingHouse = { objectId: "0xa9", initialSharedVersion: "7" };

function world(address: string | null = "0x5a") {
  const read = { accounts: 0, markets: 0 };
  const own: AccountOnChain[] = [];
  const venue = createListVenue({
    api: {} as AftermathApi, orderDetails: async () => new Map(), addressOf: async () => address,
    limitOrdersOf: async (accountId) => [{ orderId: `${accountId}-1` }],
    state: {
      accounts: async () => { read.accounts += 1; return own; },
      markets: async () => { read.markets += 1; return [{ marketId: "0xa9", symbol: "SUI", refs: { clearingHouse } } as MarketOnChain]; },
    },
  });
  return { venue, read, own };
}

test("the lists follow the account that positions go to, from the moment it is there", async () => {
  const { venue, read, own } = world();
  assert.equal(await venue.accountOf(context), null);
  own.push(account(3n, true), account(8n));
  assert.deepEqual([await venue.accountOf(context), await venue.accountOf(context), read.accounts], [8n, 8n, 2]);
});

test("without a wallet nothing is asked", async () => {
  const { venue, read } = world(null);
  assert.deepEqual([await venue.accountOf(context), read.accounts], [null, 0]);
});

test("one read of the markets serves everyone, and only the caller's own orders are named", async () => {
  const { venue, read } = world();
  assert.deepEqual([await venue.market("0xa9"), await venue.market("0xbb"), read.markets], [{ symbol: "SUI", clearingHouse }, null, 1]);
  assert.deepEqual(await venue.limitOrderIds(context), ["me-1"]);
});
