import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { privateRoute } from "../packages/core/src/modules/backend-api/private-routes.ts";

/**
 * A Sui account can replace its key and keep its address (Slush's quantum-safe
 * upgrade). Code that compares a key with the address refuses its real owner,
 * as swaps did until 2026-12-31 and sign-in until the change that added this
 * file. So one module checks users' signatures, and every other source file
 * that verifies one itself has to be listed here with its reason.
 */

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const VERIFIER = "packages/server/src/lib/sui-signature.ts";
const PRIVY_KEY = "Checks the signature Privy's own key just made for its own wallet; that key never changes.";
const EXEMPT: Readonly<Record<string, string>> = {
  "apps/web/src/components/telegram/sign-ai-buy.ts": PRIVY_KEY,
  "packages/server/src/modules/social/telegram/execution.ts": PRIVY_KEY,
  "packages/server/src/modules/social/telegram/owner-buy.ts": PRIVY_KEY,
  "packages/server/src/modules/social/telegram/privy-sui.ts": PRIVY_KEY,
};

/** The SDK's signature checks and the node's own, by any import path. */
const CHECK = /\b(?:isValid(?:Transaction|PersonalMessage)?Signature|verify(?:Transaction|PersonalMessage)Signature|verifyWithIntent|signatureVerificationService)\b|import \{[^}]*\bverifySignature\b[^}]*\} from "@mysten\/sui\/verify"|\.core\.verifySignature\b|\.verify(?:PersonalMessage|Transaction|Address)\(/;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
    return /\.(?:ts|tsx|mjs|js)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [relative(ROOT, path)] : [];
  });
}

test("only the shared verifier checks a user's Sui signature", () => {
  const roots = ["apps/web/src", "apps/workers/src", "apps/backend-api/src", "packages/core/src", "packages/server/src"];
  const checking = roots.flatMap((root) => sources(join(ROOT, root)))
    .filter((path) => CHECK.test(readFileSync(join(ROOT, path), "utf8")));
  assert.deepEqual(checking.sort(), [VERIFIER, ...Object.keys(EXEMPT)].sort(),
    `Use createSuiSignatureVerifier (${VERIFIER}): a direct check refuses accounts that replaced their key.`);
});

test("the guard recognizes the checks that refused replaced keys", () => {
  for (const source of [
    'await isValidTransactionSignature(bytes, signature, { offline: true, address })',
    'await isValidPersonalMessageSignature(message, signature, { address, offline: true })',
    'await verifyPersonalMessageSignature(message, signature, { offline: true })',
    'await client.core.verifySignature({ transaction, signature, address })',
    'await publicKey.verifyPersonalMessage(message, signature)',
    'publicKey.verifyAddress(address)',
    'import { verifySignature } from "@mysten/sui/verify";',
    'import { verifySignature } from "@mysten/sui/verify";',
  ]) assert.match(source, CHECK);
  assert.doesNotMatch("await dependencies.verifySignature(row.txBytes, userSignature, row.sender)", CHECK);
});

/** An ML-DSA-65 signature with its public key and scheme flag, in base64. */
const QUANTUM_SIGNATURE = "A".repeat(Math.ceil((1 + 3_309 + 1_952) / 3) * 4);

test("every route that takes a wallet's signature has room for a quantum-safe one", () => {
  const proof = Buffer.byteLength(JSON.stringify({ message: "m".repeat(2_048), signature: QUANTUM_SIGNATURE, rest: "r".repeat(512) }));
  for (const [method, path] of [
    ["POST", "/api/social/sign-in/session"],
    ["POST", "/api/social/me/wallets"],
    ["DELETE", "/api/social/me/wallets"],
    ["POST", "/api/launchpad/theses"],
    ["POST", "/api/launchpad/launch-assets"],
    ["POST", "/api/presale/sponsor/00000000-0000-4000-8000-000000000001/execute"],
  ] as const) {
    const route = privateRoute(method, path, "browser");
    assert.ok(route, `${method} ${path}`);
    assert.ok(route.maxBodyBytes >= proof, `${method} ${path} takes ${route.maxBodyBytes} bytes, a proof needs ${proof}`);
  }
});
