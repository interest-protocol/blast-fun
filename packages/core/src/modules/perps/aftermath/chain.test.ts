import assert from "node:assert/strict";
import test from "node:test";

import type { ClientWithCoreApi } from "@mysten/sui/client";

import { createAftermathChain, LISTED_MARKETS } from "./chain.ts";
import { MONEY_PRICE } from "./contract.ts";

test("a market that can't be read is left out only for a caller that takes it", async () => {
  const getObjects = async ({ objectIds }: { objectIds: string[] }) => ({ objects: objectIds.map((objectId) => (objectId === MONEY_PRICE.objectId ? { objectId, content: new Uint8Array() } : new Error("unread"))) });
  const chain = createAftermathChain(() => ({ core: { getObjects } }) as unknown as ClientWithCoreApi);
  await assert.rejects(chain.markets());
  const left: string[] = [];
  assert.deepEqual(await chain.markets(undefined, (symbol) => left.push(symbol)), []);
  assert.equal(new Set(left).size, LISTED_MARKETS.length);
});
