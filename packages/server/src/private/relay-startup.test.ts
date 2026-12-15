import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

test("the web relay can sign a quota namespace without loading the Redis client", async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      assert.notEqual(specifier, "@redis/client");
      return next(specifier, context);
    },
  });
  try {
    const { parseRelayConfig } = await import("./relay-config.ts");
    const config = parseRelayConfig({ BLAST_DEPLOYMENT_TARGET: "local", BLAST_REDIS_NAMESPACE: "local:test" });
    assert.match(config.quotaNamespace ?? "", /^[a-f0-9]{64}$/);
  } finally {
    hooks.deregister();
  }
});
