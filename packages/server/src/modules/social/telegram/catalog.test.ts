import assert from "node:assert/strict";
import test from "node:test";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId } from "@interest-protocol/blast-sdk/launchpad";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchObjectFixture } from "../../../../../core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { createLaunchCatalog } from "./catalog.ts";

const url = "https://mainnet.invalid/graphql";
const deployment = getBlastDeployment("mainnet");
const { chainIdentifier } = deployment;
const { originalPackageId } = deployment.packages.launchpad;
const { launchRegistry } = deployment.sharedObjects.launchpad;
const coin = (id: number) => "0x" + id.toString(16).padStart(64, "0") + "::frog::FROG";
const ref = (coinType: string) => ({
  launchId: launchId({ originalPackageId, launchRegistry }, coinType), symbol: "FROG", coinType,
});
function event(type: string, quote = SUI_COIN_TYPE, source = originalPackageId) {
  return { contents: { type: { repr: source + "::events::LaunchCreated<" + type + "," + quote + ">" } } };
}

function object(type: string, phase: "live" | "migrated" = "live", source = originalPackageId) {
  const launch = launchObjectFixture(phase, { launchId: ref(type).launchId, launchpadPackage: source, memeType: type });
  return {
    address: launch.objectId,
    owner: { initialSharedVersion: Number(launch.initialSharedVersion) },
    asMoveObject: { contents: { type: { repr: launch.type }, bcs: Buffer.from(launch.content).toString("base64") } },
  };
}

test("coalesces reads, preserves ambiguous tickers newest-first and drops foreign, migrated or mismatched launches", async (t) => {
  const nodes = [event(coin(1)), event(coin(2), USDC_COIN_TYPE), event(coin(3), SUI_COIN_TYPE, "0xf"),
    event(coin(4)), event(coin(5)), event(coin(6)), event(coin(6))];
  const fetch = t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    assert.ok(init?.signal);
    assert.equal(init.redirect, "error");
    const { variables } = JSON.parse(String(init.body));
    if (variables.event) {
      assert.equal(variables.event, originalPackageId + "::events::LaunchCreated");
      return Response.json({ data: { chainIdentifier, events: { nodes } } });
    }
    const types = [coin(6), coin(5), coin(4), coin(1)];
    assert.deepEqual(variables.keys, types.map((type) => ({ address: ref(type).launchId })));
    return Response.json({ data: { chainIdentifier,
      multiGetObjects: types.map((type) => object(type, type === coin(5) ? "migrated" : "live")),
      m0: { symbol: "FROG" }, m1: { symbol: "FROG" }, m2: { symbol: "FAKE" }, m3: { symbol: "FROG" },
    } });
  });
  const catalog = createLaunchCatalog(url);
  const expected = [ref(coin(6)), ref(coin(1))];
  const [latest, found] = await Promise.all([catalog.latest(), catalog.find("frog")]);
  assert.deepEqual(latest, expected);
  assert.deepEqual(found, expected);
  latest.pop();
  assert.deepEqual(await catalog.find("FROG"), expected);
  assert.deepEqual(await catalog.find("FRO"), []);
  assert.equal(fetch.mock.callCount(), 2);
});

test("an exact type bypasses recent events and only accepts the registry-derived launch on mainnet", async (t) => {
  const type = coin(9);
  let row = object(type, "live", "0xf");
  const fetch = t.mock.method(globalThis, "fetch", async (_input: unknown, init?: RequestInit) => {
    const { variables } = JSON.parse(String(init?.body));
    assert.deepEqual(variables, { keys: [{ address: ref(type).launchId }], t0: type });
    return Response.json({ data: { chainIdentifier, multiGetObjects: [row], m0: { symbol: "FROG" } } });
  });
  const catalog = createLaunchCatalog(url);
  for (const invalid of ["", "FROG!", type + "{}", SUI_COIN_TYPE]) assert.deepEqual(await catalog.find(invalid), []);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(catalog.find(type), { name: "TelegramCatalogError" });
  row = object(type);
  assert.deepEqual(await catalog.find(type), [ref(type)]);
  assert.deepEqual(await catalog.find(type), [ref(type)]);
  assert.equal(fetch.mock.callCount(), 2);
});

test("wrong network, GraphQL errors and oversized responses fail closed without poisoning the cache", async (t) => {
  const data = { chainIdentifier, events: { nodes: [] } };
  const responses = [
    Response.json({ data: { ...data, chainIdentifier: "another-chain" } }),
    Response.json({ data, errors: [{ message: "provider detail" }] }),
    Response.json({ data, padding: "x".repeat(256 * 1024) }),
    Response.json({ data }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift()!);
  const catalog = createLaunchCatalog(url);
  for (let i = 0; i < 3; i++) await assert.rejects(catalog.latest(), { name: "TelegramCatalogError" });
  assert.deepEqual(await catalog.latest(), []);
});
