import assert from "node:assert/strict";
import test from "node:test";

import { AIRDROP_SEND_PATH } from "@blast/core/modules/social/contracts/airdrops.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRequestContext } from "@blast/server/modules/social/route-kit/route.ts";

import { send } from "./route.ts";

const wallet = (byte: string) => `0x${byte.repeat(32)}`;

test("only a wallet's own account asks about its airdrops: anyone else reads and writes nothing", async () => {
  let transactions = 0;
  const ask = (caller: object | null, owned: string | null) => send({
    caller,
    request: new Request(`https://backend.test${AIRDROP_SEND_PATH}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sender: wallet("5e"), run_id: crypto.randomUUID(), batches: 1 }),
    }),
    json: (body: unknown) => Response.json(body),
    transaction: async () => { transactions += 1; throw new Error("reached the records"); },
  } as unknown as SocialRequestContext, { walletOf: async () => owned, find: async () => { throw new Error("asked Sui"); } });
  const refused = (code: string) => (error: unknown) => error instanceof SocialRouteError && error.code === code;
  await assert.rejects(ask(null, wallet("5e")), refused("unauthorized"));
  await assert.rejects(ask({}, wallet("6f")), refused("invalid_request"));
  await assert.rejects(ask({}, null), refused("invalid_request"));
  assert.equal(transactions, 0);
  await assert.rejects(ask({}, wallet("5e")), /reached the records/, "the wallet's own account is let in");
});
