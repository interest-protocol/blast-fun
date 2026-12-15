import assert from "node:assert/strict";
import test from "node:test";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import { TARGET } from "@blast/core/modules/robinhood/campaign.ts";
import { decodeCampaign, robinhoodHandler } from "./robinhood.ts";

const address = (byte: string) => "0x" + byte.repeat(64);
const binding = {
  launchId: address("1"), packageId: address("2"), meme: address("3") + "::meme::MEME",
  vaultId: address("4"), campaignId: address("5"),
};
const type = binding.packageId + "::blast_robinhood::Campaign<" + binding.meme + ", " + USDC_COIN_TYPE + ">";
const path = "/api/launchpad/robinhood/" + binding.launchId;
const request = new Request("https://blast.fun" + path);

function bytes(funds: bigint, settled = false) {
  const head = Buffer.alloc(73);
  head.fill(0x55, 0, 32);
  head.fill(0x44, 32, 64);
  head.writeBigUInt64LE(funds, 64);
  if (!settled) return head;
  head[72] = 1;
  return Buffer.concat([head, Buffer.of(20), Buffer.alloc(20, 1), Buffer.of(20), Buffer.alloc(20, 2), Buffer.of(32), Buffer.alloc(32, 3)]);
}

test("scope USDC amounts to the exact shared object, vault and token", () => {
  assert.deepEqual(decodeCampaign(binding, type, bytes(5n)), { state: "funding", raised: "5" });
  assert.equal(decodeCampaign(binding, type, bytes(TARGET)).state, "funded");
  assert.throws(() => decodeCampaign(binding, type, bytes(TARGET + 1n)));
  assert.throws(() => decodeCampaign(binding, type.replace("USDC", "FAKE"), bytes(0n)));
  assert.throws(() => decodeCampaign({ ...binding, vaultId: address("6") }, type, bytes(0n)));
  assert.throws(() => decodeCampaign(binding, type, Buffer.concat([bytes(0n), Buffer.of(0)])));
});

test("reconstruct donations after payout and reject inconsistent settlements", () => {
  assert.deepEqual(decodeCampaign(binding, type, bytes(0n, true)), {
    state: "settled", raised: String(TARGET), token: "0x" + "01".repeat(20),
    pool: "0x" + "02".repeat(20), evidence: "0x" + "03".repeat(32),
  });
  assert.throws(() => decodeCampaign(binding, type, bytes(1n, true)));
});

test("only read campaign state through a validated browser GET or HEAD", async () => {
  for (const method of ["GET", "HEAD"]) assert.equal(privateRoute(method, path, "browser")?.id, "launchpad.robinhood.read");
  assert.equal(privateRoute("POST", path, "browser"), null);
  assert.equal((await robinhoodHandler()(request)).status, 404);
  const read = robinhoodHandler(async () => ({ state: "funding", raised: "1" }));
  const result = await read(request);
  assert.deepEqual(await result.json(), { launchId: binding.launchId, campaign: { state: "funding", raised: "1" } });
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.equal((await read(new Request("https://blast.fun/api/launchpad/robinhood/bad"))).status, 400);
  assert.equal((await robinhoodHandler(async () => null)(request)).status, 404);
  assert.equal((await robinhoodHandler(async () => { throw new Error("offline"); })(request)).status, 503);
});
