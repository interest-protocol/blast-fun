import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    return next(specifier, context);
  },
});

const LIST = "https://www.blast.fun/api/launchpad/market/pads/coins";

test("the proxy alone says who is a guest, and lets guests in only when the setting is on", async (t) => {
  const previous = { ...process.env };
  t.after(() => {
    process.env = previous;
    takeProcessSingleton("webConfig");
  });
  const { NextRequest } = await import("next/server");
  const { proxy } = await import("#web/proxy.ts");
  const { withGateCookie } = await import("../test/fixtures/lib/web-security/api-gate-fixtures.ts");
  const ask = async (setting: string, request: Request) => {
    process.env.BLAST_GUEST_COIN_READS = setting;
    takeProcessSingleton("webConfig");
    const response = await proxy(new NextRequest(request));
    return [response.status, response.headers.get("x-middleware-request-x-blast-guest-read")];
  };
  const claims = { headers: { "x-blast-guest-read": "0" } };
  assert.deepEqual(await ask("off", new Request(LIST)), [401, null]);
  assert.deepEqual(await ask("on", new Request(LIST, claims)), [200, "1"], "a guest can't deny it");
  assert.deepEqual(await ask("on", new Request(`${LIST}?offset=5000`)), [401, null]);
  assert.deepEqual(await ask("on", withGateCookie(new Request(LIST, { headers: { "x-blast-guest-read": "1" } }))), [200, null], "a reader with a cookie is none");
});
