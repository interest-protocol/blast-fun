import assert from "node:assert/strict";
import test from "node:test";
import { anonymousPartnerHeaders } from "./response.ts";

test("relayed reads never carry the visitor's credentials or a client-sent Cloudflare key and address", () => {
  const request = new Request("https://www.blast.fun/api/social/prices", {
    headers: {
      accept: "application/json",
      cookie: "privy-token=x",
      authorization: "Bearer x",
      "x-blast-cloudflare-key": "a made-up key",
      "cf-connecting-ip": "203.0.113.7",
      "x-blast-gateway-signature": "forged",
    },
  });
  assert.deepEqual([...anonymousPartnerHeaders(request).keys()], ["accept"]);
});
