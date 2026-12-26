import { linksFixture } from "#web/components/blast-ui/blocks/coin/linked-holders.example-data.ts";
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

test("the Checks row is not drawn for a coin the read does not cover, a failed read or a coin few hold", () => {
  const row = (read: { failed: boolean; uncovered: boolean; links?: unknown }) => renderToStaticMarkup(createElement(LinkedCheckRow, {
    read: { links: null, updatedAt: null, pending: false, retry: () => undefined, ...read } as never, units: { symbol: "NOGAS", decimals: 9 },
  }));
  assert.equal(row({ failed: false, uncovered: true }), "");
  assert.equal(row({ failed: true, uncovered: false }), "");
  assert.match(row({ failed: false, uncovered: false }), /Bundle/, "a read on its way keeps its row");
  const waiting = { ...linksFixture([], 12), history: { watched: 1, complete: 1, partial: 0, pending: 11, asOfMs: 1 } };
  const unread = row({ failed: false, uncovered: false, links: waiting });
  assert.match(unread, /No answer yet\. 1 of 12 wallets read/, "unread wallets keep the row and never say No");
  assert.match(unread, /data-state="none"/, "and stay out of the verdict's colours");
  assert.equal(row({ failed: false, uncovered: false, links: linksFixture([], 9) }), "", "nine holders cannot rule a bundle out");
  assert.equal(row({ failed: false, uncovered: false, links: { ...waiting, balanceHistory: "snapshot" } }), "", "a listed coin has no history to wait for");
});
