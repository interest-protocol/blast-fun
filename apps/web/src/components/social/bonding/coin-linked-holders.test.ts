import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readCoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { LinkedCheckRow } from "#web/components/blast-ui/blocks/coin/LinkedWallets.tsx";
import { browserMarketDependencies } from "#web/components/launchpad/blast-infra-browser.ts";
import { coveredLinks } from "./coin-linked-holders.ts";

const COIN = `0x${"a".repeat(64)}::nogas::NOGAS`;

/** The links read against an answer of `status` and `body`, as the browser makes it; the status read it asks next fails. */
async function read(status: number, body: unknown) {
  const fetcher = (async (url: string) => String(url).endsWith("/links")
    ? new Response(JSON.stringify(body), { status })
    : new Response("{}", { status: 503 })) as typeof fetch;
  return coveredLinks(await readCoinLinks(COIN, browserMarketDependencies(null, fetcher)));
}

test("a coin the engine does not cover reads as not covered, never as a failure to retry", async () => {
  assert.equal(await read(404, { error: { code: "not_found", message: "Market data was not found." } }), null);
});

test("every other refusal, outage or broken answer stays a failure with Retry", async () => {
  for (const [status, code] of [[400, "invalid_parameter"], [401, "gate_required"], [404, "gone_elsewhere"], [429, "rate_limited"], [503, "not_ready"]] as const) {
    await assert.rejects(read(status, { error: { code, message: "No." } }), /Linked holders unavailable/, `${status} ${code}`);
  }
  await assert.rejects(read(404, "<html>not found</html>"), /Linked holders unavailable/);
  await assert.rejects(read(200, { provenance: {} }), /Linked holders unavailable/);
});

test("the Checks row offers Retry only after a real failure", () => {
  const row = (state: { failed: boolean; uncovered: boolean }) => renderToStaticMarkup(createElement(LinkedCheckRow, {
    read: { links: null, updatedAt: null, pending: false, retry: () => undefined, ...state }, units: { symbol: "NOGAS", decimals: 9 },
  }));
  const uncovered = row({ failed: false, uncovered: true });
  assert.match(uncovered, /Not available for this coin yet/);
  assert.doesNotMatch(uncovered, /<button|Retry/);
  assert.match(row({ failed: true, uncovered: false }), /<button[^>]*>.*Retry/);
});
