import assert from "node:assert/strict";
import test from "node:test";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import { campaignTermsKey } from "@blast/core/modules/robinhood/campaign.ts";
import { decodeCampaign, robinhoodHandler } from "./robinhood.ts";

const address = (byte: string) => "0x" + byte.repeat(64);
const TARGET = 325n;
const binding = {
  payment: { type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6 },
  budget: { minimum: 10n, liquidity: 200n, trading: 100n, serviceFee: 25n },
  registryId: address("9"), quoteToken: "0x" + "aa".repeat(20),
  worker: address("6"), verifier: address("7"), treasury: address("8"),
  launchId: address("1"), packageId: address("2"), meme: address("3") + "::meme::MEME",
  vaultId: address("4"), campaignId: "0xc68c4782b4b947aaec68c5e3b885abe2e766f71e993635bb5a0547848e35503a",
};
const type = binding.packageId + "::blast_expansion::Campaign<" + binding.meme + ", " + USDC_COIN_TYPE + ">";
const path = "/api/launchpad/robinhood/" + binding.launchId;
const request = new Request("https://blast.fun" + path);

function bytes(funds: bigint, state = 0) {
  const head = Buffer.alloc(235);
  Buffer.from(binding.campaignId.slice(2), "hex").copy(head);
  head.fill(0x44, 32, 64);
  head.writeUInt16LE(72, 64);
  head.fill(0xaa, 78, 98);
  [10n, 200n, 100n, 25n].forEach((value, i) => head.writeBigUInt64LE(value, 98 + 8 * i));
  head.fill(0x66, 130, 162);
  head.fill(0x77, 162, 194);
  head.fill(0x88, 194, 226);
  head.writeBigUInt64LE(funds, 226);
  head[234] = state;
  if (state !== 2) return head;
  return Buffer.concat([head, Buffer.alloc(12), Buffer.alloc(20, 1), Buffer.alloc(12), Buffer.alloc(20, 2), Buffer.of(32), Buffer.alloc(32, 3)]);
}

test("worker payment leaves only the verified fee and keeps cumulative funding", () => {
  assert.deepEqual(decodeCampaign(binding, type, bytes(25n, 1)), { state: "dispatched", raised: "325" });
  assert.throws(() => decodeCampaign(binding, type, bytes(0n, 1)));
  for (const offset of [64, 78, 98, 106, 114, 122, 130, 162, 194, 235]) {
    const mutated = bytes(0n, 2);
    mutated[offset] = mutated[offset]! ^ 1;
    assert.throws(() => decodeCampaign(binding, type, mutated));
  }
});

test("scope USDC amounts to the exact shared object, vault and token", () => {
  assert.deepEqual(decodeCampaign(binding, type, bytes(5n)), { state: "funding", raised: "5" });
  assert.equal(decodeCampaign(binding, type, bytes(TARGET)).state, "funded");
  assert.throws(() => decodeCampaign(binding, type, bytes(TARGET + 1n)));
  assert.throws(() => decodeCampaign(binding, type.replace("USDC", "FAKE"), bytes(0n)));
  assert.throws(() => decodeCampaign({ ...binding, registryId: address("6") }, type, bytes(0n)));
  assert.throws(() => decodeCampaign({ ...binding, vaultId: address("6") }, type, bytes(0n)));
  assert.throws(() => decodeCampaign(binding, type, Buffer.concat([bytes(0n), Buffer.of(0)])));
});

test("reconstruct donations after payout and reject inconsistent settlements", () => {
  assert.deepEqual(decodeCampaign(binding, type, bytes(0n, 2)), {
    state: "settled", raised: String(TARGET), token: "0x" + "01".repeat(20),
    pool: "0x" + "02".repeat(20), evidence: "0x" + "03".repeat(32),
  });
  assert.throws(() => decodeCampaign(binding, type, bytes(1n, 2)));
});

test("only read campaign state through a validated browser GET or HEAD", async () => {
  for (const method of ["GET", "HEAD"]) assert.equal(privateRoute(method, path, "browser")?.id, "launchpad.robinhood.read");
  assert.equal(privateRoute("POST", path, "browser"), null);
  assert.equal((await robinhoodHandler()(request)).status, 404);
  const identity = { campaignId: binding.campaignId, termsKey: campaignTermsKey(binding) };
  assert.notEqual(identity.termsKey, campaignTermsKey({ ...binding, payment: { ...binding.payment, decimals: 8 } }));
  assert.notEqual(identity.termsKey, campaignTermsKey({ ...binding, budget: { ...binding.budget, trading: 0n } }));
  const read = robinhoodHandler(async () => ({ ...identity, campaign: { state: "funding", raised: "1" } }));
  const result = await read(request);
  assert.deepEqual(await result.json(), { launchId: binding.launchId, ...identity, campaign: { state: "funding", raised: "1" } });
  assert.equal(result.headers.get("cache-control"), "private, no-store");
  assert.equal((await read(new Request("https://blast.fun/api/launchpad/robinhood/bad"))).status, 400);
  assert.equal((await robinhoodHandler(async () => null)(request)).status, 404);
  assert.equal((await robinhoodHandler(async () => { throw new Error("offline"); })(request)).status, 503);
});
