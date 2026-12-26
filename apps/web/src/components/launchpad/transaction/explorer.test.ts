import assert from "node:assert/strict";
import test from "node:test";

import { explorerTransactionUrl } from "./explorer.ts";

const DIGEST = "BMwg3HvPTPQaKr9Lnk5jjNkw1bseCftzVgdaGksass4W";

function deployment(baseUrl: string, environment: "production" | "non-production" = "production") {
  return { environment, explorer: { baseUrl } } as const;
}

test("production links open on the viewer's explorer; non-production keeps the configured base", () => {
  assert.equal(explorerTransactionUrl(deployment("https://suiscan.xyz/mainnet"), DIGEST, "suivision"), `https://suivision.xyz/txblock/${DIGEST}`);
  assert.equal(
    explorerTransactionUrl(deployment("https://explorer.example/testnet", "non-production"), DIGEST, "suivision"),
    `https://explorer.example/testnet/tx/${DIGEST}`,
  );
});

test("a local non-production explorer may use http on a loopback host", () => {
  assert.equal(
    explorerTransactionUrl(deployment("http://127.0.0.1:9001", "non-production"), DIGEST, "suiscan"),
    `http://127.0.0.1:9001/tx/${DIGEST}`,
  );
  assert.equal(explorerTransactionUrl(deployment("http://127.0.0.1:9001"), DIGEST, "suiscan"), null, "never in production");
  assert.equal(explorerTransactionUrl(deployment("http://explorer.example", "non-production"), DIGEST, "suiscan"), null);
});

test("no link is produced from an invalid base or digest", () => {
  for (const base of [
    "javascript:alert(1)",
    "https://user:secret@suiscan.xyz/mainnet",
    "https://suiscan.xyz/mainnet?ref=x",
    "https://suiscan.xyz/mainnet#tx",
    "not a url",
  ]) {
    assert.equal(explorerTransactionUrl(deployment(base), DIGEST, "suiscan"), null, base);
  }
  for (const digest of ["", "0xabc", "../../evil", `${DIGEST}/../x`]) {
    assert.equal(explorerTransactionUrl(deployment("https://suiscan.xyz/mainnet"), digest, "suiscan"), null, digest);
  }
});
