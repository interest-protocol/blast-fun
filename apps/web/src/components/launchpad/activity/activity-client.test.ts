import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { COIN_FIXTURE } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { startCoinFixtureServer, type CoinFixtureServer } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixture-server.ts";
import { activityAnchor } from "@blast/core/modules/launchpad-contract/activity.ts";
import { sameOriginFetch, TEST_APP_ORIGIN, TEST_BLAST_INFRA_KEY, testMarketRoutes } from "../../../../test/fixtures/modules/launchpad-market/testing.ts";

import { browserMarketDependencies } from "../blast-infra-browser";
import { activityReaderAfter, createActivityReader, readActivityPage, readFlow } from "./activity-client";

let fixture: CoinFixtureServer;

before(async () => {
  // A blast-infra that refuses a request without this server's key.
  fixture = await startCoinFixtureServer({ apiKey: TEST_BLAST_INFRA_KEY });
});

after(() => fixture.close());

/**
 * The browser's reads: this app's same-origin market routes, which relay blast-infra's /v1 with the key. The live
 * servers still refuse `trade_fees`, so a request that asks for it goes through routes that pass it on, as theirs will.
 */
function dependencies(apiKey?: string | null) {
  const live = sameOriginFetch(testMarketRoutes(fixture.origin, { apiKey }));
  const withFees = sameOriginFetch(testMarketRoutes(fixture.origin, {
    apiKey,
    fetch: (input, init) => {
      const url = new URL(String(input));
      url.searchParams.set("trade_fees", "true");
      return fetch(url, init);
    },
  }));
  return browserMarketDependencies(null, (input, init) => {
    const url = new URL(String(input), TEST_APP_ORIGIN);
    if (!url.searchParams.has("trade_fees")) return live(input, init);
    url.searchParams.delete("trade_fees");
    return withFees(url, init);
  });
}

test("the browser reads the classified activity page by page through the app's routes, which relay blast-infra's /v1", async () => {
  Object.assign(fixture.state, { indexed: "live", infra: "ok" });
  const first = await readActivityPage(COIN_FIXTURE.launchId, null, dependencies());
  if (first.kind !== "rows") return assert.fail(JSON.stringify(first));
  assert.equal(first.rows.length, 50);
  assert.equal(first.lagging, false);
  assert.equal(first.provenance.source, "blast-infra");
  const second = await readActivityPage(COIN_FIXTURE.launchId, first.next, dependencies());
  assert.equal(second.kind === "rows" && second.rows[0]?.position, "325874009:1:3:0");
  // A durable link reads from its record on: the record is the first row.
  const anchored = await readActivityPage(COIN_FIXTURE.launchId, activityAnchor(COIN_FIXTURE.launchId, "325910100:0:1:1").cursor, dependencies());
  assert.deepEqual(anchored.kind === "rows" && anchored.rows.slice(0, 2).map((row) => row.position), ["325910100:0:1:1", "325910100:0:1:0"]);
});

test("after migration the classified page holds the venue pool's swaps with the curve's rows; the flow comes from /v1 too", async () => {
  Object.assign(fixture.state, { indexed: "migrated", infra: "ok", venue: "ok" });
  const flow = await readFlow(COIN_FIXTURE.launchId, dependencies());
  if (flow.kind !== "flow") return assert.fail(JSON.stringify(flow));
  assert.deepEqual(flow.flow.windows.all, { netQuoteFlow: 188_000_000_000n, buyers: 11, sellers: 6 });
  const page = await readActivityPage(COIN_FIXTURE.launchId, null, dependencies());
  if (page.kind !== "rows") return assert.fail(JSON.stringify(page));
  assert.deepEqual(page.rows.slice(0, 3).map((row) => [row.position, row.kind]), [
    ["326274000:1:1:0", "venue_buy"],
    ["326254000:0:1:0", "venue_sell"],
    ["326234000:0:1:0", "venue_buy"],
  ]);
  assert.deepEqual(page.rows[0]?.labels, ["whale"]);
  assert.deepEqual(page.rows[0]?.fees, { quote: 3_000_000n, meme: 0n });
  assert.deepEqual(page.rows[1]?.fees, { quote: 0n, meme: 3_300_000n });
  assert.equal(page.rows.find((row) => row.kind === "migration")?.fees, undefined);
  // The curve's claims sit between the swaps, in position order.
  const kinds = page.rows.map((row) => row.kind);
  assert.ok(kinds.indexOf("protocol_fees_claimed") > kinds.indexOf("venue_buy"));
  assert.ok(kinds.indexOf("migration") > kinds.indexOf("creator_fees_claimed"));
});

test("today's live routes refuse the fee flag, and the page keeps every other fact", async () => {
  Object.assign(fixture.state, { indexed: "migrated", infra: "ok", venue: "ok" });
  const live = browserMarketDependencies(null, sameOriginFetch(testMarketRoutes(fixture.origin)));
  const page = await createActivityReader(COIN_FIXTURE.launchId)(null, live);
  assert.ok(page.kind === "rows" && page.rows[0]?.volumeUsd && page.rows[0].labelReasons);
  assert.equal(page.rows[0].fees, undefined);
  assert.equal(page.relay?.facts, 1);
});

test("classified activity survives a relay that has yet to allow the fee flag", async () => {
  Object.assign(fixture.state, { indexed: "migrated", infra: "ok", venue: "ok" });
  const downstream = dependencies();
  let now = Date.now();
  const relayFacts = { retryAt: 0, facts: 0 };
  const read = createActivityReader(COIN_FIXTURE.launchId, () => now, relayFacts);
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/activity")) {
      requests.push(url.search);
      if (url.searchParams.has("trade_fees")) {
        return Response.json({ error: { code: "invalid_parameter", message: "Invalid parameters." } }, { status: 400 });
      }
    }
    return downstream.fetch(input, init);
  };
  const relay = { ...downstream, fetch: fetcher };
  const page = await read(null, relay);
  assert.deepEqual(requests, ["?view=classified&limit=50&wallet_labels=true&trade_fees=true&label_reasons=true&volume_usd=true", "?view=classified&limit=50&wallet_labels=true&label_reasons=true&volume_usd=true"]);
  assert.equal(page.kind, "rows");
  assert.deepEqual(page.rows[0]?.labels, ["whale"]);
  assert.equal(page.rows[0]?.fees, undefined);
  assert.equal(page.rows[0]?.volumeUsd, "3.4521", "a trade keeps the dollars it was recorded with");

  assert.deepEqual(page.relay, { retryMs: 300_000, facts: 1 });
  const seeded = await readActivityPage(COIN_FIXTURE.launchId, null, relay, relayFacts);
  assert.ok(seeded.kind === "rows" && seeded.relay && seeded.relay.retryMs <= 300_000);
  assert.deepEqual(requests.splice(2), [requests[1]], "the server reuses only the negotiated fee capability");
  now += 15_000;
  const again = await read(null, relay);
  assert.ok(again.kind === "rows" && again.relay?.retryMs === 285_000);
  assert.deepEqual(requests.slice(2), [requests[1]], "the next poll skips the rejected flag");
  requests.length = 0;
  const browser = await activityReaderAfter(COIN_FIXTURE.launchId, page, () => now)(null, relay);
  assert.ok(browser.kind === "rows" && browser.rows[0]?.volumeUsd && browser.rows[0].labelReasons);
  assert.equal(requests.length, 1, "the browser starts from what the server found, and keeps every fact");
  const fresh = await createActivityReader(COIN_FIXTURE.launchId)(null, downstream);
  assert.ok(fresh.kind === "rows" && fresh.rows[0]?.fees, "another feed negotiates independently");
  now += 300_000;
  const upgraded = await read(null, downstream);
  assert.ok(upgraded.kind === "rows" && upgraded.rows[0]?.fees, "the feed recovers after a relay upgrade");
});

test("a relay that knows fees but not label reasons keeps fees", async () => {
  Object.assign(fixture.state, { indexed: "migrated", infra: "ok", venue: "ok" });
  const downstream = dependencies();
  const relayFacts = { retryAt: 0, facts: 0 };
  const read = createActivityReader(COIN_FIXTURE.launchId, Date.now, relayFacts);
  const requests: string[] = [];
  const relay = {
    ...downstream,
    fetch: (async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/activity")) {
        requests.push(url.search);
        if (url.searchParams.has("label_reasons")) {
          return Response.json({ error: { code: "invalid_parameter", message: "Invalid parameters." } }, { status: 400 });
        }
      }
      return downstream.fetch(input, init);
    }) as typeof fetch,
  };
  const page = await read(null, relay);
  assert.ok(page.kind === "rows" && page.rows[0]?.fees);
  assert.equal(page.relay?.facts, 4);
  assert.deepEqual(requests.map(search => new URLSearchParams(search).has("trade_fees")), [true, false, true, false, true]);
  requests.length = 0;
  await read(null, relay);
  assert.deepEqual(requests, ["?view=classified&limit=50&wallet_labels=true&trade_fees=true"], "the next poll starts from what the relay accepted");
});

test("a relay that has yet to allow the dollars keeps the fees and the label reasons", async () => {
  Object.assign(fixture.state, { indexed: "migrated", infra: "ok", venue: "ok" });
  const downstream = dependencies();
  const relay = {
    ...downstream,
    fetch: (async (input, init) => new URL(String(input)).searchParams.has("volume_usd")
      ? Response.json({ error: { code: "invalid_parameter", message: "Invalid parameters." } }, { status: 400 })
      : downstream.fetch(input, init)) as typeof fetch,
  };
  const page = await createActivityReader(COIN_FIXTURE.launchId)(null, relay);
  assert.ok(page.kind === "rows" && page.rows[0]?.fees && page.rows[0].labelReasons);
  assert.equal(page.rows[0].volumeUsd, undefined);
});

test("rejecting every activity request never suppresses fees", async () => {
  Object.assign(fixture.state, { indexed: "migrated", infra: "ok", venue: "ok" });
  const read = createActivityReader(COIN_FIXTURE.launchId);
  const refused = await read(null, {
    ...dependencies(),
    fetch: async () => Response.json({ error: { code: "invalid_parameter", message: "Invalid parameters." } }, { status: 400 }),
  });
  assert.deepEqual(refused, { kind: "failed", reason: "invalid_parameter" });
  const next = await read(null, dependencies());
  assert.ok(next.kind === "rows" && next.rows[0]?.fees);
});

test("a starting, unreachable or refusing blast-infra is a failed read with its reason", async () => {
  Object.assign(fixture.state, { indexed: "live", infra: "starting", venue: "ok" });
  assert.deepEqual(await readActivityPage(COIN_FIXTURE.launchId, null, dependencies()), { kind: "failed", reason: "unavailable" });
  assert.deepEqual(await readFlow(COIN_FIXTURE.launchId, dependencies()), { kind: "failed", reason: "unavailable" });
  Object.assign(fixture.state, { infra: "down" });
  assert.deepEqual(await readActivityPage(COIN_FIXTURE.launchId, null, dependencies()), { kind: "failed", reason: "unreachable" });
  Object.assign(fixture.state, { infra: "lagging" });
  const lagging = await readActivityPage(COIN_FIXTURE.launchId, null, dependencies());
  assert.equal(lagging.kind === "rows" && lagging.lagging, true);
  Object.assign(fixture.state, { infra: "ok" });
  // Another list's token never reaches blast-infra.
  assert.deepEqual(await readActivityPage(COIN_FIXTURE.launchId, "not-a-token", dependencies()), { kind: "failed", reason: "invalid_parameter" });
  // A server without blast-infra's key reads nothing: the route answers Unavailable, never the refusal's words.
  assert.deepEqual(await readActivityPage(COIN_FIXTURE.launchId, null, dependencies(null)), { kind: "failed", reason: "unavailable" });
});
