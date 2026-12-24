import assert from "node:assert/strict";
import test from "node:test";
import { SOCIAL_COINS_PRIVATE_ROUTES } from "@blast/core/modules/backend-api/private/social-coins-contracts.ts";
import type { VerifiedPrivateProof } from "@blast/core/modules/backend-api/private-gateway.ts";
import { clearCoinCatalog, installCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { siteOrigin } from "../lib/site-origin.ts";
import { installRuntimeConfig } from "../../test/fixtures/config/runtime-config.ts";
import { LISTED_COIN_ROWS } from "../../../core/test/fixtures/modules/social/listed-coins.ts";
import { privateApi } from "./api.ts";
import { testClient } from "../../../core/test/fixtures/lib/web-security/client-address.ts";

installRuntimeConfig();
const site = siteOrigin();

test("coins transport preserves original caller and Origin authority", async () => {
  // The coin list has no caller: it is the one route here that only the website's servers may ask for.
  for (const route of SOCIAL_COINS_PRIVATE_ROUTES.filter((contract) => !contract.ssrOnly)) {
    const proof: VerifiedPrivateProof = { route, namespace: "coins", purpose: "browser", siteOrigin: site, ip: "127.0.0.1", issued: "1", bodySha256: "0".repeat(64), nonce: "test" };
    const path = route.id === "social.me.wallet" ? "/api/social/me/wallet" : "/api/social/me/transfers/id";
    for (const foreign of [false, true]) {
      const response = await privateApi(new Request(site + path, { method: route.method, ...(foreign ? { headers: { origin: "https://foreign.invalid" } } : {}) }), { proof, client: testClient() });
      assert.equal(response.status, foreign ? 403 : 401);
    }
  }
});

test("the coin list is not there before it is read, then it is sent whole", async () => {
  const route = SOCIAL_COINS_PRIVATE_ROUTES.find((contract) => contract.ssrOnly)!;
  const proof: VerifiedPrivateProof = { route, namespace: "coins", purpose: "ssr-read", siteOrigin: site, ip: "127.0.0.1", issued: "1", bodySha256: "0".repeat(64), nonce: "test" };
  const ask = () => privateApi(new Request(site + route.path), { proof, client: testClient() });
  clearCoinCatalog();
  assert.equal((await ask()).status, 503);
  installCoinCatalog(LISTED_COIN_ROWS);
  const response = await ask();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { coins: LISTED_COIN_ROWS });
  const rest = LISTED_COIN_ROWS.filter((row) => row.symbol !== "LEAF");
  installCoinCatalog(rest, { partial: true });
  assert.deepEqual(await (await ask()).json(), { coins: rest, partial: true }, "a list that lacks wrong coins says so");
  // Bun runs the files after this one in the same process.
  installCoinCatalog(LISTED_COIN_ROWS);
});
