import assert from "node:assert/strict";
import test from "node:test";

import { MAYAN_BRIDGE_OUT_DEV_ORIGIN } from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";

import { mayanBridgeOutAllowed } from "./mayan-bridge-out.ts";

test("only the enabled, verified dev browser relay can use the shared API's reverse bridge", () => {
  const dev = { purpose: "browser", siteOrigin: MAYAN_BRIDGE_OUT_DEV_ORIGIN } as const;
  assert.equal(mayanBridgeOutAllowed(dev, false), false);
  assert.equal(mayanBridgeOutAllowed(dev, true), true);
  assert.equal(mayanBridgeOutAllowed({ ...dev, siteOrigin: "https://blast.fun" }, true), false);
  assert.equal(mayanBridgeOutAllowed({ ...dev, siteOrigin: "https://dev.blast.fun.example.org" }, true), false);
  assert.equal(mayanBridgeOutAllowed({ ...dev, purpose: "ssr-read" }, true), false);
});
