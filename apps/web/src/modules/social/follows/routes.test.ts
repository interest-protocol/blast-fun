import assert from "node:assert/strict";
import test from "node:test";

import { SOCIAL_CALLSIGN_PATTERN } from "@blast/core/modules/social/contracts/accounts.ts";
import {
  SOCIAL_FOLLOW_ACCOUNT_PREFIX,
  socialFollowPath,
} from "@blast/core/modules/social/contracts/follows.ts";
import { createSocialValidator } from "@blast/core/modules/social/contracts/validate.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { followPathParameter } from "@blast/server/modules/social/follows/route.ts";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { apiRoutePaths, assertApiAllow } from "#web/test/fixtures/api-routes.ts";

test("T-009-AC-2 (AC-034): the follow routes take a callsign or a presale id, never an address", async () => {
  const socialPrefix = "/api/social/";
  const routes = [...apiRoutePaths()].filter((path) => path.startsWith(socialPrefix)).map((path) => path.slice(socialPrefix.length));
  const follows = routes.filter((path) => path === "follows" || path.startsWith("follows/")).sort();
  assert.deepEqual(follows, ["follows/account/:callsign", "follows/presale/:presale_id"]);
  // No social route at all has an address-like path parameter or segment. The exceptions are
  // T-017's static `me/wallets` (linking the caller's own wallet; the address travels in the body)
  // and UI-14's static `me/wallet` (the caller's own Blast wallet; it names no address), and the
  // static `me/following/wallets` (the named wallets of the caller's follows; it takes no address), and
  // the static `me/wallets/session` (opens a wallet the caller already linked; the address travels in the body),
  // and the public `wallets/:address` (a wallet page: chain figures only for an address no account holds;
  // a held address answers its public callsign or `portfolio_private`, never the account behind it).
  // The trade feed contains indexed public fills only and does not resolve an account.
  assert.ok(routes.includes("wallets/:address/trades"));
  await assertApiAllow(`/api/social/wallets/0x${"ab".repeat(32)}/trades`, "GET, HEAD, OPTIONS");
  assert.ok(routes.includes("wallets/:address/routed-trades"));
  await assertApiAllow(`/api/social/wallets/0x${"ab".repeat(32)}/routed-trades`, "GET, HEAD, OPTIONS");
  // The map exposes only public on-chain amounts and transfers. It never resolves the account.
  assert.ok(routes.includes("wallets/:address/map"));
  await assertApiAllow(`/api/social/wallets/0x${"ab".repeat(32)}/map`, "GET, HEAD, OPTIONS");
  for (const path of routes) {
    if (path === "wallets/:address/map" || path === "wallets/:address/routed-trades" || path === "wallets/:address/trades") continue;
    if (path === "me/wallets" || path === "me/wallets/challenge" || path === "me/wallets/session" || path === "me/wallet" || path === "me/following/wallets" || path === "wallets/:address") continue;
    // The iPhone app's calls for the caller's own Blast wallets, which take no address; a withdrawal's address travels in the body.
    if (["app/wallets", "me/app-wallet", "me/app-wallet/sign", "me/app-wallet/withdraw", "me/app-wallet/send"].includes(path)) continue;
    assert.doesNotMatch(path, /address|wallet/i, path);
  }
  await assertApiAllow("/api/social/follows/account/kai_9", "DELETE, OPTIONS, PUT");
  await assertApiAllow(`/api/social/follows/presale/0x${"ab".repeat(32)}`, "DELETE, OPTIONS, PUT");
});

test("T-009-AC-2: an address is never a callsign; path parameters are one decoded, well-formed segment", () => {
  const address = `0x${"1a2b".padStart(64, "0")}`;
  assert.equal(SOCIAL_CALLSIGN_PATTERN.test(address), false);
  assert.equal(SUI_OBJECT_ID_PATTERN.test(address), true);
  const parse = (path: string) =>
    followPathParameter(new Request(`https://blast.fun${path}`), SOCIAL_FOLLOW_ACCOUNT_PREFIX, SOCIAL_CALLSIGN_PATTERN, "callsign");
  assert.equal(parse(socialFollowPath({ kind: "account", callsign: "kai_9" })), "kai_9");
  for (const path of [
    socialFollowPath({ kind: "account", callsign: address }),
    "/api/social/follows/account/",
    "/api/social/follows/account/kai/x",
    "/api/social/follows/account/%ZZ",
    "/api/social/follows/account/KAI",
    "/api/social/follows/presale/kai",
  ]) {
    assert.throws(
      () => parse(path),
      (error) => error instanceof SocialRouteError && error.code === "invalid_parameter" && error.extra.parameter === "callsign",
      path,
    );
  }
  assert.equal(
    socialFollowPath({ kind: "presale", presale_id: address }),
    `/api/social/follows/presale/${address}`,
  );
});

test("T-009-AC-4 (AC-125): the published viewer-state request schema bounds each list at 50 well-formed ids", () => {
  const validator = createSocialValidator();
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `a:${i}:0:0:0`);
  assert.deepEqual(validator.validate("viewer-state-request", {}).errors, []);
  assert.deepEqual(
    validator.validate("viewer-state-request", { entry_ids: ids(50), callsigns: ["kai"], presale_ids: [`0x${"ab".repeat(32)}`] }).errors,
    [],
  );
  for (const body of [{ entry_ids: ids(51) }, { callsigns: [`0x${"ab".repeat(32)}`] }, { addresses: [] }, { presale_ids: ["0xAB"] }]) {
    assert.equal(validator.validate("viewer-state-request", body).valid, false, JSON.stringify(body).slice(0, 60));
  }
});
