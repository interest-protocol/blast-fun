import assert from "node:assert/strict";
import test from "node:test";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import {
  createSyntheticPrivyGateway,
  SYNTHETIC_PRIVY_DID as did,
  SYNTHETIC_SUI_ADDRESS as address,
  syntheticPrivyUser,
} from "../../../../core/test/fixtures/lib/privy-adapter/fixtures.ts";
import {
  createEmbeddedSuiWalletResolver,
  createPrivyOnboardingAdapter,
  createPrivySessionVerifier,
} from "./adapter.ts";

const main = {
  id: "main",
  address,
  type: "wallet",
  chain_type: "sui",
  connector_type: "embedded",
  wallet_client_type: "privy",
  imported: false,
  user_can_sign: true,
  recovery_method: "privy-v2",
};
const ai = { ...main, id: "ai", address: "0x" + "ab".repeat(32) };
const accessToken = "synthetic-access-token";

function setup(wallets: unknown[], pin: string | null = address) {
  const calls: string[] = [];
  const cache = {
    async get(subject: string) {
      assert.equal(subject, did);
      calls.push("cache");
      return pin;
    },
    async put() {
      assert.fail("must not change the main wallet");
    },
  };
  const gateway = {
    ...createSyntheticPrivyGateway("success"),
    async getUser(subject: string) {
      assert.equal(subject, did);
      calls.push("privy");
      const user = syntheticPrivyUser({ withWallet: false });
      return { id: user.id, linked_accounts: [...user.linked_accounts, ...wallets] };
    },
    async createEmbeddedSuiWallet() {
      assert.fail("must not create another wallet");
    },
  };
  const adapter = { appId: "synthetic-privy-app", now: () => 2_000_000_000, gateway };
  return {
    calls,
    resolver: createEmbeddedSuiWalletResolver({ cache, gateway }),
    session: createPrivySessionVerifier({ ...adapter, walletCache: cache }),
    onboarding: createPrivyOnboardingAdapter(adapter),
  };
}

test("fresh approval and session verification match the registered main in either order", async () => {
  for (const wallets of [
    [main, ai],
    [ai, main],
  ]) {
    const { calls, resolver, session } = setup(wallets);
    assert.equal(await resolver.resolveEmbeddedSuiWallet(did), address);
    assert.deepEqual(calls, ["cache"]);
    assert.equal(await resolver.resolveExistingEmbeddedSuiWallet(did), address);
    assert.deepEqual(calls, ["cache", "cache", "privy"]);
    assert.equal((await session.verifySession(accessToken)).suiWalletAddress, address);
  }
});

test("single pinned legacy wallets work for launchpad sessions but never prove fresh consent", async () => {
  const { imported, user_can_sign, ...legacy } = main;
  for (const wallet of [legacy, { ...legacy, imported }, { ...legacy, user_can_sign }]) {
    const { session, resolver } = setup([wallet]);
    assert.equal((await session.verifySession(accessToken)).suiWalletAddress, address);
    assert.equal(await resolver.resolveExistingEmbeddedSuiWallet(did), null);
    const multiple = setup([ai, wallet]);
    assert.equal((await multiple.session.verifySession(accessToken)).suiWalletAddress, null);
    assert.equal(await multiple.resolver.resolveExistingEmbeddedSuiWallet(did), null);
  }
});

test("legacy compatibility does not accept a mismatched pin or invalid ownership fields", async () => {
  for (const candidate of [
    { ...ai, imported: undefined, user_can_sign: undefined },
    { ...main, imported: null },
    { ...main, imported: true },
    { ...main, user_can_sign: false },
    { ...main, user_can_sign: "true" },
  ]) {
    const { session, resolver } = setup([candidate]);
    assert.equal((await session.verifySession(accessToken)).suiWalletAddress, null);
    assert.equal(await resolver.resolveExistingEmbeddedSuiWallet(did), null);
  }
});

test("a missing or unusable main does not switch a fresh check to the AI wallet", async () => {
  for (const candidate of [
    { ...main, connector_type: "injected" },
    { ...main, chain_type: "ethereum" },
    { ...main, wallet_client_type: "external" },
    { ...main, imported: true },
    { ...main, user_can_sign: false },
    { ...main, user_can_sign: undefined },
    { ...main, user_can_sign: "true" },
    { ...main, imported: null },
    { ...main, imported: undefined },
    undefined,
  ]) {
    const { resolver, session } = setup([ai, candidate]);
    assert.equal(await resolver.resolveExistingEmbeddedSuiWallet(did), null);
    assert.equal((await session.verifySession(accessToken)).suiWalletAddress, null);
  }
});

test("approval never enrolls an address and ambiguity cannot trigger creation or cache writes", async () => {
  const { calls, resolver, onboarding, session } = setup([ai, main], null);
  assert.equal(await resolver.resolveExistingEmbeddedSuiWallet(did), null);
  assert.deepEqual(calls, ["cache"]);
  const ambiguous = { code: "WALLET_RESOLUTION_FAILED" };
  await assert.rejects(resolver.resolveEmbeddedSuiWallet(did), ambiguous);
  await assert.rejects(session.verifySession(accessToken), ambiguous);
  await assert.rejects(onboarding.verifyXIdentityAndResolveWallet(accessToken), ambiguous);
  await assert.rejects(onboarding.verifyXIdentityAndGetExistingWallet(accessToken), ambiguous);
});

test("duplicate address or conflicting wallet ID cannot prove fresh membership", async () => {
  for (const duplicate of [
    { ...main, id: ai.id },
    { ...ai, id: main.id },
  ]) {
    const { resolver } = setup([main, duplicate]);
    await assert.rejects(resolver.resolveExistingEmbeddedSuiWallet(did), PrivyAdapterError);
  }
});

test("fresh approval never falls back to cache when Privy is down or returns another user", async () => {
  for (const wrongUser of [true, false]) {
    const resolver = createEmbeddedSuiWalletResolver({
      cache: { get: async () => address, put: async () => assert.fail() },
      gateway: {
        async getUser() {
          if (!wrongUser) throw new PrivyAdapterError("PROVIDER_UNAVAILABLE");
          return { id: "did:privy:another", linked_accounts: [main] };
        },
      },
    });
    await assert.rejects(resolver.resolveExistingEmbeddedSuiWallet(did), {
      code: wrongUser ? "PROVIDER_RESPONSE_INVALID" : "PROVIDER_UNAVAILABLE",
    });
    await assert.rejects(resolver.resolveExistingEmbeddedSuiWallet("invalid"), {
      code: "INVALID_ACCESS_TOKEN",
    });
  }
});
