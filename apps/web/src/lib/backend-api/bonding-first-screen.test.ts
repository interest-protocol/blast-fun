import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { DiscoveryResponse } from "@blast/core/modules/launchpad-discovery/rows.ts";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    return next(specifier, context);
  },
});
const { bondingSnapshotFill, canSeedBondingSnapshot, readCachedBondingSnapshot } = await import("./bonding-snapshot-cache.ts");
const { handleDiscoveryRequest } = await import("@blast/server/modules/launchpad-discovery/resource.ts");
const { parseDiscoveryResponse } = await import("@blast/core/modules/launchpad-discovery/rows.ts");
const { discoveryFixtureEngine } = await import("../../../../../packages/server/test/fixtures/modules/launchpad-discovery/fixture-engine.ts");
const { FIXTURE_TIMESTAMP_MS } = await import("../../../../../packages/server/test/fixtures/modules/launchpad-contract/fixtures.ts");

test("the first-screen cache retains the source clock and admits only fresh, usable snapshots", async () => {
  const origin = "https://blast.test/api/launchpad/discovery?catalog=bonding&sort=progress&q=&limit=12";
  const engine = discoveryFixtureEngine({ state: () => "serving", now: () => FIXTURE_TIMESTAMP_MS });
  const answer = parseDiscoveryResponse(await (await handleDiscoveryRequest(new Request(origin), engine)).json());
  assert.equal(answer.section.state, "available");
  const checkpointTime = answer.section.provenance?.timestampMs;
  assert.ok(checkpointTime);
  const now = checkpointTime + 2_000;
  const seed = { answer, nowMs: now - 1_000 };
  assert.equal(canSeedBondingSnapshot(seed, "catalog", now), true);
  assert.equal(canSeedBondingSnapshot(seed, "catalog", seed.nowMs + 8_001), false);
  assert.equal(canSeedBondingSnapshot({ answer, nowMs: checkpointTime + 16_000 }, "catalog", checkpointTime + 16_000), false);
  assert.equal(canSeedBondingSnapshot({ answer, nowMs: checkpointTime }, "featured", checkpointTime - 1), false);
  if (answer.section.state !== "available") throw new Error("fixture unavailable");

  const filtered: DiscoveryResponse = {
    ...answer, section: { ...answer.section, data: { ...answer.section.data, rows: [], nextCursor: "continue" } },
  };
  assert.equal(canSeedBondingSnapshot({ ...seed, answer: filtered }, "catalog", now), false);
  assert.equal(canSeedBondingSnapshot({ ...seed, answer: { ...answer, section: { ...answer.section, state: "stale", reason: "stale checkpoint" } } }, "featured", now), false);
  assert.equal(seed.answer.section.provenance?.timestampMs, checkpointTime);
});

test("only the candidate browser route fills a missing snapshot from its existing response", async () => {
  const scope = "bonding-single-owner-test";
  const run = "bcache-candidate-01-scope1";
  const url = "https://dev.blast.fun/api/launchpad/discovery?catalog=bonding&sort=progress&q=&limit=12";
  const browserRequest = new Request(url, { headers: { referer: `https://dev.blast.fun/bonding?bonding_cache_probe=${run}` } });
  assert.equal(bondingSnapshotFill(browserRequest, undefined), undefined);
  assert.equal(bondingSnapshotFill(new Request(url, { headers: { "x-blast-internal-bonding-run": run } }), scope), undefined);
  assert.equal(bondingSnapshotFill(new Request(url + "&cursor=next", { headers: browserRequest.headers }), scope), undefined);
  assert.equal(await readCachedBondingSnapshot(scope, "catalog"), null);

  const checkpointTime = Date.now();
  const engine = discoveryFixtureEngine({ state: () => "serving", now: () => checkpointTime });
  const response = await handleDiscoveryRequest(browserRequest, engine);
  const source = parseDiscoveryResponse(await response.clone().json()).section.provenance?.timestampMs;
  assert.ok(source);
  const fill = bondingSnapshotFill(browserRequest, scope);
  assert.ok(fill);
  await fill(response);
  assert.equal(response.bodyUsed, false);

  const seed = await readCachedBondingSnapshot(scope, "catalog");
  assert.ok(seed);
  assert.equal(seed.answer.section.provenance?.timestampMs, source);
  assert.equal(await readCachedBondingSnapshot(scope, "featured"), null);
});
