import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

test("shell configuration and Quick Buy preferences load without request signers or quote schemas", async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      assert.doesNotMatch(resolved.url, /\/(?:private-gateway|relay-client|cetus-route|mayan-bridge-out|trades)\.ts$/);
      return resolved;
    },
  });
  try {
    const { parseWebConfig } = await import("./web-config.ts");
    const { createContentSecurityPolicy } = await import("./web-security/browser-policy.ts");
    const { parsePresetPrefs } = await import("../components/blast-ui/preset-prefs.ts");
    const config = parseWebConfig({
      BLAST_DEPLOYMENT_TARGET: "local",
      NEXT_PUBLIC_SITE_URL: "https://dev.blast.fun",
      NEXT_PUBLIC_MAYAN_BRIDGE_ENABLED: "1",
      NEXT_PUBLIC_MAYAN_BRIDGE_OUT_DEV: "1",
    });
    assert.equal(config.bridgeOut, true);
    assert.ok(createContentSecurityPolicy({ nonce: null }).includes("https://api-sui.cetus.zone"));
    assert.equal(parsePresetPrefs(encodeURIComponent(JSON.stringify({ slippageBps: 501 }))).slippageBps, 500);
  } finally {
    hooks.deregister();
  }
});

test("shell queries share the contracts' validator", async () => {
  const validators = new Set<string>();
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      if (specifier === "zod") validators.add(resolved.url);
      return resolved;
    },
  });
  try {
    await import("../components/social/queries.ts");
    assert.equal(validators.size, 1, [...validators].join("\n"));
  } finally {
    hooks.deregister();
  }
});

test("checking for a wallet cookie does not initialize PostgreSQL", async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const resolved = next(specifier, context);
      assert.notEqual(specifier, "pg");
      assert.doesNotMatch(resolved.url, /\/modules\/database\//);
      return resolved;
    },
  });
  try {
    const { readHeaderSession } = await import("../modules/social/accounts/header-session.ts");
    const result = await readHeaderSession(new Request("https://blast.fun/"), () => assert.fail("unexpected account read"), false);
    assert.equal(result?.session.signedIn, false);
  } finally {
    hooks.deregister();
  }
});
