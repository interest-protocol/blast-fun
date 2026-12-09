import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import Ajv2020 from "ajv/dist/2020.js";

import { v1Projection } from "@blast/server/modules/partner-api/v1/presales.ts";

/**
 * The partner launch lists (discovery, a wallet's launches, and the market read of a wallet's
 * launches) carry fields the shared reads grew after v1 was published. The live release check
 * tolerates extra fields, so this test is the leak guard: each body, with every such field set,
 * fails the pinned contract strictly (`additionalProperties: false`) and passes once the v1 adapter
 * projects it, with every published value kept.
 */
type Json = Record<string, unknown>;

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Json;
const contract = read("../../scripts/partner-api-live/contract.json") as {
  operations: Record<string, { schema: Json }>;
  components: Json;
};
const fixtures = read("../../scripts/partner-api-live/responses.fixture.json") as Record<string, Json>;

const CONTRACT_ID = "https://blast.fun/test/partner-v1";
const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
ajv.addSchema({ $id: CONTRACT_ID, components: contract.components });
/** A strict validator for one pinned operation's 200 body. */
function strict(operation: string) {
  const schema = contract.operations[operation]?.schema;
  assert.ok(schema, `contract.json pins ${operation}`);
  return ajv.compile(JSON.parse(JSON.stringify(schema).replaceAll('"#/components/', `"${CONTRACT_ID}#/components/`)));
}

function assertLeakClosed(operation: string, name: Parameters<typeof v1Projection>[0], path: string, published: Json, shared: Json) {
  const validate = strict(operation);
  assert.equal(validate(published), true, `${operation}: the published body validates (${JSON.stringify(validate.errors)})`);
  assert.equal(validate(shared), false, `${operation}: the shared body's extra fields fail the strict contract`);
  const project = v1Projection(name, path);
  assert.ok(project, `${path} has a v1 projection`);
  const before = structuredClone(shared);
  const projected = project(shared);
  assert.equal(validate(projected), true, `${operation}: the projected body validates (${JSON.stringify(validate.errors)})`);
  assert.deepEqual(projected, published, `${operation}: the projection keeps every published value`);
  assert.deepEqual(shared, before, `${operation}: the first-party body is not changed`);
}

const discovery = fixtures.discovery!;
const metrics = discovery.metrics as Record<string, { holders: unknown; market: Json }>;
const [launchId, metric] = Object.entries(metrics)[0]!;
const coinType = ((discovery.section as Json).data as { rows: Json[] }).rows[0]!.coinType as string;
/** The fields the shared discovery envelope adds, and the website's FDV on each market summary. */
const sharedEnvelope = {
  openingRounds: { [launchId]: { potQuote: "1000000000", endsAtMs: 1792584000000 } },
  verifiedTeam: [launchId],
  legacyMarket: { [coinType]: { ...metric.market, fdvAsOfMs: 1792584000000 } },
  legacyFdvUsd: { [coinType]: "12000.5" },
};
const withFdv = (market: Json) => ({ ...market, fdv_usd: "12000.5" });
const sharedMetrics = { [launchId]: { ...metric, market: withFdv(metric.market) } };
const wallet = "0x" + "a".repeat(64);

test("v1 discovery drops opening rounds, the verified badge, V1 pool figures and each market's FDV", () => {
  assertLeakClosed("discovery", "discovery", "/api/v1/discovery", discovery, {
    ...discovery,
    ...sharedEnvelope,
    metrics: sharedMetrics,
  });
});

test("v1 wallet launches (the discovery envelope) drop the same fields", () => {
  const published = { section: discovery.section, metrics };
  assertLeakClosed("walletLaunches", "wallet_launches", `/api/v1/wallets/${wallet}/launches`, published, {
    ...published,
    ...sharedEnvelope,
    metrics: sharedMetrics,
  });
});

test("v1 market wallet launches drop each row's market FDV", () => {
  const pool = fixtures.pool!;
  const row = { ...(pool.pool as Json), metadata: null, created_at_ms: 1792497600000, migration: null, market: metric.market };
  const published = { address: wallet, launches: [row], next_cursor: null, provenance: pool.provenance };
  assertLeakClosed("marketWalletLaunches", "market", `/api/v1/market/wallets/${wallet}/launches`, published, {
    ...published,
    launches: [{ ...row, market: withFdv(metric.market) }],
  });
});
