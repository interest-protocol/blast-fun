import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { Venues } from "./index.ts";
import {
  createOrderReader,
  limitFloorAtoms,
  orderCapabilities,
  protectedMinimumOut,
} from "./orders.ts";

// Mainnet checkpoint 355928855. The ID is fixed independently of the SDK derivation.
const coinType = "0x4d69c1257245972c26a488ccd9749b5885d4550cc881dc5bd465f56e8ab2cb8d::jj::JJ";
const launchId = "0x13cd3a476823a88cda5143a32a0b5a15fdf2fc37c123c589d38f73e14f22250f";
const otherId = "0x" + "1".repeat(64);
const generic = { venue: "router" as const, coinType, amount: "1.00", slippageBps: 100 };
const blast = { ...generic, venue: "blast" as const, launchId };
const route = {
  coinType,
  input: "1",
  outputAtoms: "10001",
  protocols: ["BlastFun"],
  blastPools: [launchId],
};
const market = {
  launchId,
  coinType,
  symbol: "JJ",
  lifecycle: "Live" as const,
  decimals: 9,
  checkpoint: "355928855",
  priceSui: null,
  asOf: new Date().toISOString(),
};

function reader(overrides: Partial<Pick<Venues, "aftermath" | "read">> = {}) {
  return createOrderReader({
    aftermath: async () => route,
    read: async () => market,
    ...overrides,
  });
}

test("integer limits and slippage always round in the trader's favor", () => {
  const max = (1n << 64n) - 1n;
  assert.equal(limitFloorAtoms(10n, 2n, 3n), 7n);
  assert.equal(limitFloorAtoms(max, max, max), max);
  assert.equal(protectedMinimumOut(max, 1), 18444899399302180660n);
  assert.equal(protectedMinimumOut(1n, 9999), 1n);
  assert.equal(protectedMinimumOut(10001n, 100), 9901n);
  assert.equal(protectedMinimumOut(10001n, 0, 9999n), 10001n);
  assert.equal(protectedMinimumOut(10001n, 100, 9999n), 9999n);
  assert.throws(() => limitFloorAtoms(max, 2n, 1n));
  assert.throws(() => limitFloorAtoms(1n, 2n, 0n));
  assert.throws(() => protectedMinimumOut(2n, 100, 0n));
  assert.throws(() => protectedMinimumOut(max + 1n, 100));
});

test("Blast quote binds the launch and passes only public coin type and normalized spend", async (t) => {
  const aftermath = t.mock.fn(async () => route);
  const read = t.mock.fn(async () => market);
  const orders = reader({ aftermath, read });
  const result = await orders.quote({ ...blast, limitFloorAtoms: "10002" });
  assert.deepEqual(result, {
    status: "quoted",
    venue: "blast",
    coinType,
    input: "1",
    outputAtoms: "10001",
    minimumOutAtoms: "10002",
    slippageBps: 100,
    meetsLimit: false,
    protocols: ["BlastFun"],
  });
  assert.deepEqual(aftermath.mock.calls[0].arguments, [coinType, "1"]);
  assert.deepEqual(read.mock.calls[0].arguments, [launchId]);
  const exact = await orders.quote({ ...blast, limitFloorAtoms: "10001" });
  assert.ok(exact.status === "quoted" && exact.meetsLimit && exact.minimumOutAtoms === "10001");
});

test("unverified pads and wrong launch IDs never fall back to another venue", async (t) => {
  const aftermath = t.mock.fn(async () => route);
  const orders = reader({ aftermath });
  for (const venue of ["blast", "router", "suipump", "popular"] as const) {
    const capabilities = orderCapabilities(venue);
    assert.equal(capabilities.dca, "unverified");
    assert.equal(capabilities.limit, "unverified");
    if (venue === "popular" || venue === "suipump") {
      assert.equal(capabilities.router, "unverified");
      assert.deepEqual(await orders.quote({ ...generic, venue }), { status: "unverified" });
    }
  }
  assert.deepEqual(await orders.quote({ ...blast, launchId: otherId }), { status: "unverified" });
  assert.equal(aftermath.mock.callCount(), 0);
});

test("a DEX route can be previewed only as its own route", async () => {
  const orders = reader({
    aftermath: async () => ({ ...route, protocols: ["Cetus"], blastPools: [] }),
  });
  assert.deepEqual(await orders.quote(blast), { status: "unverified" });
  const result = await orders.quote(generic);
  assert.ok(result.status === "quoted" && result.meetsLimit && result.minimumOutAtoms === "9901");
  assert.deepEqual(result.protocols, ["Cetus"]);
});

test("wrong assets, mixed pools and closed or stale curves fail closed", async () => {
  for (const change of [
    { protocols: ["BlastFun", "Bluefin"] },
    { blastPools: [otherId] },
    { blastPools: [] },
    { blastPools: [launchId, otherId] },
    { input: "2" },
    { coinType: SUI_COIN_TYPE },
  ]) {
    const orders = reader({ aftermath: async () => ({ ...route, ...change }) });
    assert.deepEqual(await orders.quote(blast), { status: "unverified" });
  }
  for (const change of [
    { lifecycle: "Migrated" as const },
    { coinType: SUI_COIN_TYPE },
    { launchId: otherId },
    { asOf: new Date(Date.now() - 16000).toISOString() },
    { asOf: "invalid" },
  ]) {
    const orders = reader({ read: async () => ({ ...market, ...change }) });
    assert.deepEqual(await orders.quote(blast), { status: "unverified" });
    assert.deepEqual(await orders.quote(generic), { status: "unverified" });
  }
});

test("invalid inputs are rejected before reaching the provider", async (t) => {
  const aftermath = t.mock.fn(async () => route);
  const orders = reader({ aftermath });
  for (const change of [
    { wallet: otherId },
    { launchId: undefined },
    { coinType: "JJ" },
    { coinType: SUI_COIN_TYPE },
    ...["0", "1e2", "18446744073.709551616"].map((amount) => ({ amount })),
    ...["0", ".5", "1e3", "18446744073709551616"].map((limitFloorAtoms) => ({ limitFloorAtoms })),
    ...[-1, 10000, 0.1, NaN].map((slippageBps) => ({ slippageBps })),
  ]) {
    await assert.rejects(orders.quote({ ...blast, ...change }));
  }
  assert.equal(aftermath.mock.callCount(), 0);
});

test("provider faults do not expose upstream responses or fabricate prices", async () => {
  const unavailable = { status: "unavailable" };
  const failed = reader({
    aftermath: async () => {
      throw new Error("provider details");
    },
  });
  assert.deepEqual(await failed.quote(blast), unavailable);
  for (const outputAtoms of ["0", "1e5", "18446744073709551616"]) {
    const orders = reader({ aftermath: async () => ({ ...route, outputAtoms }) });
    assert.deepEqual(await orders.quote(blast), unavailable);
  }
});
