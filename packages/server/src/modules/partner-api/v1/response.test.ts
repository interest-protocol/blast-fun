import assert from "node:assert/strict";
import test from "node:test";
import { CLOUDFLARE_KEY_HEADER } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { anonymousPartnerHeaders } from "./response.ts";

test("relayed reads never carry the visitor's credentials or the Cloudflare key and address", () => {
  const request = new Request("https://www.blast.fun/api/social/prices", {
    headers: {
      accept: "application/json",
      cookie: "privy-token=x",
      authorization: "Bearer x",
      [CLOUDFLARE_KEY_HEADER]: "the zone's secret",
      "cf-connecting-ip": "203.0.113.7",
      "x-blast-gateway-signature": "forged",
    },
  });
  assert.deepEqual([...anonymousPartnerHeaders(request).keys()], ["accept"]);
});
