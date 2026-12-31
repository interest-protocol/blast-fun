import assert from "node:assert/strict";
import test from "node:test";

import { mayanBridgeOutAllowed } from "./mayan-bridge-out.ts";

test("only the enabled, verified browser relays of blast.fun and dev can use the reverse bridge", () => {
  const dev = { purpose: "browser", siteOrigin: "https://dev.blast.fun" } as const;
  for (const siteOrigin of ["https://www.blast.fun", "https://dev.blast.fun"]) {
    assert.equal(mayanBridgeOutAllowed({ ...dev, siteOrigin }, false), false);
    assert.equal(mayanBridgeOutAllowed({ ...dev, siteOrigin }, true), true);
  }
  // blast.fun redirects to www, so no relay signs for it.
  assert.equal(mayanBridgeOutAllowed({ ...dev, siteOrigin: "https://blast.fun" }, true), false);
  assert.equal(mayanBridgeOutAllowed({ ...dev, siteOrigin: "https://dev.blast.fun.example.org" }, true), false);
  assert.equal(mayanBridgeOutAllowed({ ...dev, purpose: "ssr-read" }, true), false);
});
