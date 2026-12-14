import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";

import { SignJWT } from "jose";
import { createPrivyTokenVerifier } from "@blast/core/lib/privy-adapter/token-verifier.ts";
import { privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import { MemoryRateLimiter } from "@blast/core/modules/web-security/route-limits.ts";
import { testClient } from "../../../../../core/test/fixtures/lib/web-security/client-address.ts";
import { createSocialRouteKit } from "../route-kit/route.ts";
import { createSocialTelegramRoute } from "./route.ts";
import type { BotWallet } from "./manual-store.ts";

const origin = "https://frontend.test";
const path = "/api/social/telegram";
const appId = "test-privy-app";
const did = "did:privy:telegram-owner";
const account = {
  account_id: randomUUID(),
  kind: "new",
  callsign: "testuser",
  display_name: null,
  avatar_url: null,
  x_handle: null,
  verified: false,
  onboarding: { shown: true, completed: true },
  privacy: "private",
  sharing_since_ms: null,
} as const;
const address = `0x${"21".repeat(32)}`;
const config = {
  clientId: "123456",
  botUsername: "test_bot",
  secret: "never return",
};
const challenge = randomUUID();
const grantId = randomUUID();
const telegramId = "987654321";
const confirm = {
  action: "confirm",
  approved: true,
  code: "0123456789abcdef",
  challenge,
};
const { publicKey, privateKey } = generateKeyPairSync("ec", {
  namedCurve: "P-256",
});
const sign = (subject = did, audience = appId) =>
  new SignJWT({ sid: "test-session" })
    .setProtectedHeader({ alg: "ES256" })
    .setSubject(subject)
    .setIssuer("privy.io")
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);

const main = {
  walletId: "primary",
  address,
  delegated: false,
  otherSigners: false,
};
const secondary = {
  walletId: "secondary",
  address: "0x" + "31".repeat(32),
  delegated: true,
  otherSigners: false,
};
const enable = {
  action: "enable",
  walletId: secondary.walletId,
  grantId,
  telegramId,
  approved: true,
};
const disable = { action: "disable", walletId: secondary.walletId, grantId };

async function fixture(
  withManual = false,
  aiWallet?: Parameters<typeof createSocialTelegramRoute>[0]["aiWallet"],
) {
  const kit = createSocialRouteKit({
    expectedOrigin: origin,
    verifyAccessToken: createPrivyTokenVerifier({
      appId,
      verificationKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
    }),
    accounts: {
      resolve: async () => assert.fail("account provisioning is not permitted"),
      resolveWallet: async () => assert.fail("wallet login is not permitted"),
    },
    walletSessions: { live: async () => ({ address }) },
    limiter: new MemoryRateLimiter(),
    primary: () => assert.fail(),
    metricSampleRate: 0,
    tradingVisible: () => false,
  });
  const state = {
    enabled: true,
    entitled: true,
    member: true,
    linked: false,
    canceled: false,
    stale: false,
    fresh: 0,
    revoked: 0,
  };
  const manual = {
    signerId: "bot-signer" as string | null,
    policyId: "bot-policy" as string | null,
    wallets: [{ ...main }, { ...secondary }],
    saved: [] as BotWallet[],
    offline: false,
    primary: address,
    reads: 0,
    allowWrite: true,
  };
  const expected = {
    grantId,
    accountId: account.account_id,
    telegramId,
    address,
    linkedAtMs: 1,
  };
  const handlers = createSocialTelegramRoute({
    aiWallet,
    canProvision: async (id, link) =>
      id === config.clientId && link.grantId === grantId && state.entitled,
    manual: withManual
      ? {
          privy: {
            get signerId() {
              return manual.signerId;
            },
            get policyId() {
              return manual.policyId;
            },
            async wallets(subject) {
              assert.equal(subject, did);
              manual.reads++;
              if (manual.offline) throw new Error("offline");
              return manual.wallets.map((wallet) => ({
                ...wallet,
                secret: "never return",
              }));
            },
          },
          store(botId) {
            assert.equal(botId, config.clientId);
            return {
              async wallets(link) {
                assert.deepEqual(link, expected);
                return manual.saved;
              },
              async enable(link, wallet) {
                assert.deepEqual(link, expected);
                if (!manual.allowWrite) return false;
                manual.saved.push(wallet);
                return true;
              },
              async disable(link, id) {
                assert.deepEqual(link, expected);
                const before = manual.saved.length;
                manual.saved = manual.saved.filter((wallet) => wallet.walletId !== id);
                return before !== manual.saved.length;
              },
            };
          },
        }
      : undefined,
    kit,
    config: () => (state.enabled ? config : null),
    resolveAccount: async (id) => (id === did ? account : null),
    store: (botId) => {
      assert.equal(botId, config.clientId);
      return {
        byAccount: async (id) =>
          id === account.account_id && state.linked
            ? { accountId: id, address, grantId, telegramId, linkedAtMs: 1 }
            : null,
        start: async (id, wallet) => {
          assert.deepEqual([id, wallet], [account.account_id, address]);
          return challenge;
        },
        confirm: async (id, wallet, proof, code) => {
          assert.deepEqual([id, wallet], [account.account_id, address]);
          if (proof !== challenge || code !== confirm.code || state.linked || state.canceled)
            return false;
          state.linked = true;
          return true;
        },
        cancelPending: async (id, proof) => {
          assert.equal(id, account.account_id);
          if (proof !== challenge || state.canceled) return false;
          state.canceled = true;
          state.linked = false;
          return true;
        },
        revoke: async (id) => {
          assert.equal(id, grantId);
          state.revoked++;
          state.linked = false;
          return true;
        },
      };
    },
    resolveWallet: async (subject, fresh) => {
      assert.equal(subject, did);
      if (fresh) state.fresh++;
      return state.stale ? null : manual.primary;
    },
    member: async (id, wallet, subject) => {
      assert.deepEqual([id, wallet, subject], [account.account_id, manual.primary, did]);
      return state.member;
    },
  });
  const authorization = "Bearer " + (await sign());
  async function call(input?: unknown, extra: Record<string, string> = {}, query = "") {
    const method = input === undefined ? "GET" : "POST";
    const headers = {
      origin,
      authorization,
      "content-type": "application/json",
      ...extra,
    };
    const res = await handlers[method](
      new Request(origin + path + query, {
        method,
        headers,
        body: JSON.stringify(input),
      }),
      testClient(),
    );
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    return { status: res.status, data: await res.json() };
  }
  return { call, state, manual };
}

test("Telegram is only exposed through the signed private browser gateway", () => {
  for (const method of ["GET", "HEAD", "POST"]) {
    assert.equal(
      privateRoute(method, path, "browser")?.id,
      method === "POST" ? "social.telegram.action" : "social.telegram.status",
    );
    assert.equal(privateRoute(method, path, "ssr-read"), null);
  }
  assert.equal(privateRoute("PUT", path, "browser"), null);
});

test("valid Privy authentication, an existing account and same-origin action are all required", async () => {
  const { call, state } = await fixture();
  assert.equal(
    (
      await call(undefined, {
        authorization: "Bearer " + (await sign(did, "wrong-app")),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call(undefined, {
        authorization: "",
        cookie: "__Host-blast_wallet=" + "a".repeat(43),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call(undefined, {
        authorization: "Bearer " + (await sign("did:privy:other")),
      })
    ).status,
    409,
  );
  assert.equal((await call(confirm, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await call(confirm, { "sec-fetch-site": "cross-site" })).status, 403);
  state.enabled = false;
  assert.equal((await call()).status, 404);
  assert.equal((await call(confirm)).status, 404);
  assert.equal(state.linked, false);
});

test("the private bot proof activates a link once with fresh wallet verification and no credentials returned", async () => {
  const { call, state } = await fixture();
  const status = {
    address,
    clientId: config.clientId,
    botUsername: config.botUsername,
  };
  assert.deepEqual(await call(), {
    status: 200,
    data: { ...status, linked: false, grantId: null },
  });
  assert.deepEqual(await call({ action: "start", address }), {
    status: 200,
    data: { challenge },
  });
  assert.equal((await call()).data.linked, false);
  assert.deepEqual(await call(confirm), { status: 200, data: { ok: true } });
  assert.equal(state.fresh, 1);
  assert.equal((await call(confirm)).status, 400);
  assert.deepEqual(await call(), {
    status: 200,
    data: { ...status, linked: true, grantId, telegramId },
  });
});

test("malformed codes fail before the Privy lookup and valid codes must match the pending request", async () => {
  const { call, state } = await fixture();
  await call({ action: "start", address });
  for (const code of [
    undefined,
    123,
    confirm.code.slice(1),
    confirm.code + "1",
    confirm.code.toUpperCase(),
    "g".repeat(16),
    confirm.code + "\n",
  ]) {
    assert.equal((await call({ ...confirm, code })).status, 400);
  }
  assert.equal(state.fresh, 0);
  assert.equal((await call({ ...confirm, code: "1".repeat(16) })).status, 400);
  assert.equal((await call({ ...confirm, challenge: randomUUID() })).status, 400);
  assert.equal(state.linked, false);
});

test("repeated incorrect proofs are throttled before the Privy lookup without blocking cancellation", async () => {
  const { call, state } = await fixture();
  await call({ action: "start", address });
  for (let attempt = 1; attempt < 30; attempt++) {
    assert.equal((await call({ ...confirm, code: "0".repeat(16) })).status, 400);
  }
  assert.equal((await call(confirm)).status, 429);
  assert.equal(state.fresh, 29);
  assert.equal(state.linked, false);
  assert.equal((await call({ action: "cancel", challenge })).status, 200);
});

test("closed payload, explicit consent, Telegram proof and wallet membership are mandatory", async () => {
  const { call, state } = await fixture();
  for (const input of [
    { action: "start" },
    { action: "start", address: `0x${"22".repeat(32)}` },
    { ...confirm, approved: false },
    { ...confirm, accountId: "other" },
    { ...confirm, telegramId },
    { ...confirm, idToken: "invalid" },
    { action: "buy" },
  ]) {
    assert.equal((await call(input)).status, 400);
  }
  assert.equal((await call(confirm, {}, "?address=other")).status, 400);
  assert.equal((await call({ ...confirm, code: "a".repeat(16_384) })).status, 413);
  state.stale = true;
  assert.equal((await call(confirm)).status, 409);
  state.stale = false;
  state.member = false;
  assert.equal((await call()).status, 409);
  assert.equal((await call(confirm)).status, 409);
  assert.equal(state.linked, false);
});

test("only the same-origin owner can cancel the matching challenge before Telegram confirmation", async () => {
  const { call, state } = await fixture();
  await call({ action: "start", address });
  const cancel = { action: "cancel", challenge };
  assert.equal((await call(cancel, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await call(cancel, { authorization: "" })).status, 401);
  assert.equal((await call({ ...cancel, accountId: "other" })).status, 400);
  assert.equal((await call({ action: "cancel" })).status, 400);
  assert.equal(state.canceled, false);
  assert.deepEqual(await call(cancel), { status: 200, data: { ok: true } });
  assert.equal((await call(confirm)).status, 400);
  assert.equal((await call(cancel)).status, 400);
});

test("cancel can undo concurrent activation by challenge without affecting a replacement link", async () => {
  const { call, state } = await fixture();
  await call({ action: "start", address });
  assert.equal((await call(confirm)).status, 200);
  state.stale = true;
  assert.equal((await call({ action: "cancel", challenge: randomUUID() })).status, 400);
  assert.equal(state.linked, true);
  assert.deepEqual(await call({ action: "cancel", challenge }), {
    status: 200,
    data: { ok: true },
  });
  assert.equal(state.linked, false);
  assert.equal(state.revoked, 0);
});

test("a stale wallet remains disconnectable by its owner and only the active grant can be revoked", async () => {
  const { call, state } = await fixture();
  state.linked = true;
  state.stale = true;
  state.member = false;
  assert.equal((await call()).data.grantId, grantId);
  assert.equal((await call({ action: "disconnect", grantId: randomUUID() })).status, 400);
  assert.equal(state.revoked, 0);
  assert.deepEqual(await call({ action: "disconnect", grantId }), {
    status: 200,
    data: { ok: true },
  });
  assert.equal((await call({ action: "disconnect", grantId })).status, 400);
  assert.equal(state.revoked, 1);
});

test("owner can opt in one secondary wallet and see only verified public delegation details", async () => {
  const { call, state, manual } = await fixture(true);
  assert.equal((await call()).data.manual, undefined);
  assert.equal((await call(enable)).status, 400);
  assert.equal(manual.reads, 0);
  state.linked = true;
  manual.saved = [{ walletId: main.walletId, address: secondary.address }];
  assert.deepEqual((await call()).data.manual, {
    telegramId,
    signerId: manual.signerId,
    policyId: manual.policyId,
    wallets: [
      { ...main, enabled: false },
      { ...secondary, enabled: false },
    ],
  });
  manual.saved = [];
  assert.deepEqual(await call(enable), { status: 200, data: { ok: true } });
  assert.equal(state.fresh, 1);
  assert.deepEqual(manual.saved, [{ walletId: secondary.walletId, address: secondary.address }]);
  assert.deepEqual((await call()).data.manual.wallets, [
    { ...main, enabled: false },
    { ...secondary, enabled: true },
  ]);
});

test("manual grants need an approved same-origin owner request naming the active grant, sender and wallet", async () => {
  const { call, state, manual } = await fixture(true);
  state.linked = true;
  assert.equal((await call(enable, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await call(enable, { authorization: "" })).status, 401);
  for (const change of [
    { approved: false },
    { approved: undefined },
    { walletId: "bad/id" },
    { address },
    { grantId: randomUUID() },
    { telegramId: "123" },
    { telegramId: undefined },
    { signerId: "other" },
  ]) {
    assert.equal((await call({ ...enable, ...change })).status, 400);
  }
  assert.equal(state.fresh, 0);
  assert.equal(manual.reads, 0);
  assert.equal((await call({ ...enable, walletId: "unknown" })).status, 400);
  assert.equal((await call({ ...enable, walletId: main.walletId })).status, 400);
  manual.wallets[1].otherSigners = true;
  assert.equal((await call(enable)).status, 400);
  manual.wallets[1].otherSigners = false;
  manual.allowWrite = false;
  assert.equal((await call(enable)).status, 400);
  assert.deepEqual(manual.saved, []);
});

test("a missing or changed primary, lost membership, or ambiguous Privy data blocks activation", async () => {
  const { call, state, manual } = await fixture(true);
  state.linked = true;
  state.stale = true;
  assert.equal((await call(enable)).status, 409);
  state.stale = false;
  manual.primary = secondary.address;
  assert.equal((await call(enable)).status, 409);
  manual.primary = address;
  state.member = false;
  assert.equal((await call(enable)).status, 409);
  assert.equal((await call()).data.manual, undefined);
  assert.equal(manual.reads, 0);
  state.member = true;
  for (const wallets of [
    [secondary],
    [main, secondary, secondary],
    [main, { ...secondary, address }],
  ]) {
    manual.wallets = wallets;
    assert.equal((await call(enable)).status, 409);
    assert.equal((await call()).data.manual, undefined);
  }
  assert.deepEqual(manual.saved, []);
});

test("missing signer configuration prevents activation and Privy outages cannot prevent revocation", async () => {
  const { call, state, manual } = await fixture(true);
  state.linked = true;
  manual.signerId = null;
  assert.equal((await call()).data.manual.signerId, null);
  assert.equal((await call(enable)).status, 400);
  manual.signerId = "bot-signer";
  manual.policyId = null;
  assert.equal((await call(enable)).status, 400);
  assert.equal(state.fresh, 0);
  manual.policyId = "bot-policy";
  assert.equal((await call(enable)).status, 200);
  manual.offline = true;
  assert.equal((await call(enable)).status, 503);
  const status = (await call()).data;
  assert.equal(status.manual, undefined);
  assert.equal(status.grantId, grantId);
  const reads = manual.reads;
  state.stale = true;
  assert.equal((await call({ ...disable, grantId: randomUUID() })).status, 400);
  assert.equal((await call(disable, { authorization: "" })).status, 401);
  assert.equal((await call(disable, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal(manual.saved.length, 1);
  assert.deepEqual(await call(disable), { status: 200, data: { ok: true } });
  assert.equal(manual.saved.length, 0);
  assert.equal(manual.reads, reads);
  assert.equal((await call({ action: "disconnect", grantId })).status, 200);
});

test("only the current linked Privy owner can provision a separate AI wallet with explicit consent", async () => {
  const projection = {
    address: secondary.address,
    network: "sui:mainnet",
    balanceMist: "0",
    depositEnabled: false,
    tradingEnabled: false,
  } as const;
  const request = {
    action: "create_ai_wallet",
    grantId,
    telegramId,
    approved: true,
  };
  let creations = 0;
  let offline = false;
  const { call, state } = await fixture(false, {
    async recover() {
      return null;
    },
    async read(link, owner) {
      assert.equal(owner, did);
      assert.equal(link.address, address);
      if (offline) throw new Error("offline");
      return creations ? projection : null;
    },
    async create(link, consent, owner) {
      assert.equal(owner, did);
      assert.equal(link.grantId, grantId);
      assert.equal(consent.telegramId, telegramId);
      creations++;
      return projection;
    },
  });
  assert.equal((await call(request)).status, 400);
  state.linked = true;
  const status = (await call()).data;
  assert.equal(status.aiWallet, null);
  assert.equal(status.telegramId, telegramId);
  for (const forged of [
    { approved: false },
    { grantId: randomUUID() },
    { telegramId: "42" },
    { address },
  ]) {
    assert.equal((await call({ ...request, ...forged })).status, 400);
  }
  state.member = false;
  assert.equal((await call()).data.aiWallet, undefined);
  assert.equal((await call(request)).status, 409);
  state.member = true;
  assert.equal(creations, 0);
  state.entitled = false;
  assert.equal((await call()).data.aiWallet, undefined);
  assert.equal((await call(request)).status, 401);
  state.entitled = true;
  assert.equal((await call(request)).status, 200);
  assert.equal(creations, 1);
  assert.deepEqual((await call()).data.aiWallet, projection);
  offline = true;
  assert.equal((await call()).data.aiWallet, undefined);
  assert.equal((await call({ action: "disconnect", grantId })).status, 200);
  assert.equal((await call(request)).status, 400);
  assert.equal(creations, 1);
});

test("a disconnect during a failed provider read cannot confirm the old grant", async () => {
  const { call, state } = await fixture(false, {
    async read() {
      state.linked = false;
      throw new Error("offline");
    },
    async create() {
      return assert.fail();
    },
    async recover() {
      return assert.fail();
    },
  });
  state.linked = true;
  const result = await call();
  assert.equal(result.status, 400);
  assert.equal(result.data.grantId, undefined);
  assert.equal(result.data.telegramId, undefined);
  assert.equal((await call()).data.linked, false);
});

test("owner recovery is independent of Telegram or payment and cannot select a wallet", async () => {
  const request = { action: "recover_ai_wallet" };
  let reads = 0;
  let missing = false;
  const { call, state } = await fixture(false, {
    async read() {
      return assert.fail();
    },
    async create() {
      return assert.fail();
    },
    async recover(id, owner, main) {
      assert.deepEqual([id, owner, main], [account.account_id, did, address]);
      reads++;
      return missing
        ? null
        : {
            walletId: secondary.walletId,
            address: secondary.address,
            secret: "never return",
          };
    },
  });
  state.entitled = false;
  assert.equal((await call()).data.ownerRecoveryEnabled, true);
  assert.equal((await call({ ...request, walletId: main.walletId })).status, 400);
  assert.equal((await call(request, { authorization: "" })).status, 401);
  assert.equal((await call(request, { origin: "https://another.test" })).status, 403);
  state.member = false;
  assert.equal((await call(request)).status, 409);
  assert.equal(reads, 0);
  state.member = true;
  assert.deepEqual((await call(request)).data, {
    walletId: secondary.walletId,
    address: secondary.address,
  });
  missing = true;
  assert.equal((await call(request)).status, 409);
  state.stale = true;
  assert.equal((await call(request)).status, 409);
  assert.equal(reads, 2);
});
