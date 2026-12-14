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

const origin = "https://frontend.test";
const path = "/api/social/telegram";
const appId = "test-privy-app";
const did = "did:privy:telegram-owner";
const account = {
  account_id: randomUUID(), kind: "new", callsign: "testuser", display_name: null, avatar_url: null,
  x_handle: null, verified: false, onboarding: { shown: true, completed: true }, privacy: "private", sharing_since_ms: null,
} as const;
const address = `0x${"21".repeat(32)}`;
const config = { clientId: "123456", botUsername: "test_bot", secret: "never return" };
const challenge = randomUUID();
const grantId = randomUUID();
const telegramId = "987654321";
const confirm = { action: "confirm", approved: true, code: "0123456789abcdef", challenge };
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const sign = (subject = did, audience = appId) => new SignJWT({ sid: "test-session" })
  .setProtectedHeader({ alg: "ES256" }).setSubject(subject).setIssuer("privy.io")
  .setAudience(audience).setIssuedAt().setExpirationTime("5m").sign(privateKey);

async function fixture() {
  const kit = createSocialRouteKit({
    expectedOrigin: origin,
    verifyAccessToken: createPrivyTokenVerifier({ appId, verificationKey: publicKey.export({ type: "spki", format: "pem" }).toString() }),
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
  const state = { enabled: true, member: true, linked: false, canceled: false, stale: false, fresh: 0, revoked: 0 };
  const handlers = createSocialTelegramRoute({
    kit,
    config: () => state.enabled ? config : null,
    resolveAccount: async (id) => id === did ? account : null,
    store: (botId) => {
      assert.equal(botId, config.clientId);
      return {
        byAccount: async (id) => id === account.account_id && state.linked
          ? { accountId: id, address, grantId, telegramId, linkedAtMs: 1 } : null,
        start: async (id, wallet) => {
          assert.deepEqual([id, wallet], [account.account_id, address]);
          return challenge;
        },
        confirm: async (id, wallet, proof, code) => {
          assert.deepEqual([id, wallet], [account.account_id, address]);
          if (proof !== challenge || code !== confirm.code || state.linked || state.canceled) return false;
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
      return state.stale ? null : address;
    },
    member: async (id, wallet, subject) => {
      assert.deepEqual([id, wallet, subject], [account.account_id, address, did]);
      return state.member;
    },
  });
  const authorization = "Bearer " + await sign();
  async function call(input?: unknown, extra: Record<string, string> = {}, query = "") {
    const method = input === undefined ? "GET" : "POST";
    const headers = { origin, authorization, "content-type": "application/json", ...extra };
    const res = await handlers[method](new Request(origin + path + query, {
      method, headers, body: JSON.stringify(input),
    }), testClient());
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    return { status: res.status, data: await res.json() };
  }
  return { call, state };
}

test("Telegram is only exposed through the signed private browser gateway", () => {
  for (const method of ["GET", "HEAD", "POST"]) {
    assert.equal(privateRoute(method, path, "browser")?.id, method === "POST" ? "social.telegram.action" : "social.telegram.status");
    assert.equal(privateRoute(method, path, "ssr-read"), null);
  }
  assert.equal(privateRoute("PUT", path, "browser"), null);
});

test("valid Privy authentication, an existing account and same-origin action are all required", async () => {
  const { call, state } = await fixture();
  assert.equal((await call(undefined, { authorization: "Bearer " + await sign(did, "wrong-app") })).status, 401);
  assert.equal((await call(undefined, { authorization: "", cookie: "__Host-blast_wallet=" + "a".repeat(43) })).status, 401);
  assert.equal((await call(undefined, { authorization: "Bearer " + await sign("did:privy:other") })).status, 409);
  assert.equal((await call(confirm, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await call(confirm, { "sec-fetch-site": "cross-site" })).status, 403);
  state.enabled = false;
  assert.equal((await call()).status, 404);
  assert.equal((await call(confirm)).status, 404);
  assert.equal(state.linked, false);
});

test("the private bot proof activates a link once with fresh wallet verification and no credentials returned", async () => {
  const { call, state } = await fixture();
  const status = { address, clientId: config.clientId, botUsername: config.botUsername };
  assert.deepEqual(await call(), { status: 200, data: { ...status, linked: false, grantId: null } });
  assert.deepEqual(await call({ action: "start", address }), { status: 200, data: { challenge } });
  assert.equal((await call()).data.linked, false);
  assert.deepEqual(await call(confirm), { status: 200, data: { ok: true } });
  assert.equal(state.fresh, 1);
  assert.equal((await call(confirm)).status, 400);
  assert.deepEqual(await call(), { status: 200, data: { ...status, linked: true, grantId } });
});

test("malformed codes fail before the Privy lookup and valid codes must match the pending request", async () => {
  const { call, state } = await fixture();
  await call({ action: "start", address });
  for (const code of [undefined, 123, confirm.code.slice(1), confirm.code + "1", confirm.code.toUpperCase(),
    "g".repeat(16), confirm.code + "\n"]) {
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
  for (const input of [{ action: "start" }, { action: "start", address: `0x${"22".repeat(32)}` },
    { ...confirm, approved: false }, { ...confirm, accountId: "other" },
    { ...confirm, telegramId }, { ...confirm, idToken: "invalid" }, { action: "buy" }]) {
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
  assert.deepEqual(await call({ action: "cancel", challenge }), { status: 200, data: { ok: true } });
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
  assert.deepEqual(await call({ action: "disconnect", grantId }), { status: 200, data: { ok: true } });
  assert.equal((await call({ action: "disconnect", grantId })).status, 400);
  assert.equal(state.revoked, 1);
});
