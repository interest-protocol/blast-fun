import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { GrpcTypes } from "@mysten/sui/grpc";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import {
  createTradeFixtureChain, tradeFixtureCurve, TRADE_LAUNCH_ID, TRADE_MEME_TYPE,
} from "../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { createBlastMarket } from "./market.ts";

const deployment = getBlastDeployment("mainnet");
const unavailable = { name: "TelegramMarketError" };

// Exercise the real transport and SDK decoder with a local gRPC-Web message and trailers.
function frame(flag: number, data: Uint8Array) {
  const head = Buffer.alloc(5);
  head[0] = flag;
  head.writeUInt32BE(data.length, 1);
  return Buffer.concat([head, data]);
}

async function fixture(t: TestContext, overrides: Parameters<typeof createTradeFixtureChain>[0] = {}) {
  const chain = createTradeFixtureChain({
    curve: { ...tradeFixtureCurve(), memeFeeBps: 100n },
    ...overrides,
  });
  const { object } = await chain.client.core.getObject({ objectId: TRADE_LAUNCH_ID, include: { content: true } });
  const launch = {
    objectId: TRADE_LAUNCH_ID,
    objectType: object.type.replace(/^0x[^:]+/, deployment.packages.launchpad.originalPackageId),
    contents: { value: object.content },
    owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 12n },
  };
  const headers = {
    "content-type": "application/grpc-web-text+proto",
    "x-sui-checkpoint-height": "415005",
    "x-sui-chain-id": deployment.chainIdentifier,
    "x-sui-timestamp": new Date().toISOString(),
  };
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    const data = GrpcTypes.GetObjectResponse.toBinary({ object: launch });
    const body = Buffer.concat([frame(0, data), frame(128, Buffer.from("grpc-status: 0\r\n"))]);
    return new Response(body.toString("base64"), { headers });
  });
  return { ...createBlastMarket("https://node.invalid"), launch, headers, fetch };
}

test("one exact launch read, concurrent requests coalesce and later requests refresh", async (t) => {
  const { read, fetch } = await fixture(t);
  for (const id of ["TOAD", "0x1b", TRADE_MEME_TYPE, " " + TRADE_LAUNCH_ID]) {
    await assert.rejects(read(id), unavailable);
  }
  assert.equal(fetch.mock.callCount(), 0);
  const [market, same] = await Promise.all([read(TRADE_LAUNCH_ID), read(TRADE_LAUNCH_ID)]);
  assert.equal(market, same);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(market.launchId, TRADE_LAUNCH_ID);
  assert.equal(market.coinType, TRADE_MEME_TYPE);
  assert.equal(market.symbol, "TOAD");
  assert.equal(market.lifecycle, "Live");
  assert.equal(market.checkpoint, "415005");
  assert.equal(market.decimals, 9);
  await read(TRADE_LAUNCH_ID);
  assert.equal(fetch.mock.callCount(), 2);
});

test("buy and sell take net amounts, exact fees and burns, with a 1% minimum rounded up", async (t) => {
  const { read, quote } = await fixture(t);
  const market = await read(TRADE_LAUNCH_ID);
  assert.deepEqual(quote(market, "buy", ".100"), {
    input: "0.1", output: "16906.306568911", minimum: "16737.243503222", fee: "0.001 SUI + 170.770773424 TOAD",
  });
  assert.deepEqual(quote(market, "sell", "10000000.000000001"), {
    input: "10000000.000000001", output: "54.908975534", minimum: "54.359885779",
    fee: "0.554636117 SUI + 100000.000000001 TOAD + 198000 TOAD burned",
  });
});

test("six-decimal tokens, dust, invalid precision, overflow, exhausted reserves and refunds", async (t) => {
  const { read, quote } = await fixture(t, {
    memeDecimals: 6,
    curve: { ...tradeFixtureCurve(), memeReserve: 690_000_000_000_000n },
  });
  const market = await read(TRADE_LAUNCH_ID);
  assert.equal(market.decimals, 6);
  assert.equal(quote(market, "buy", "0.1").output, "17077.077342");
  assert.throws(() => quote(market, "sell", "1.0000001"), unavailable);
  assert.throws(() => quote(market, "sell", "300000000"), unavailable);
  for (const amount of ["", "0", "-1", "1,5", "1e2", "0.000000001", "0.0000000001", "12000", "18446744073.709551616"]) {
    assert.throws(() => quote(market, "buy", amount), unavailable);
  }
});

test("reject wrong ID, foreign package, wrong quote, unshared object and mismatched BCS UID", async (t) => {
  const { read, launch } = await fixture(t);
  const other = "0x" + "ab".repeat(32);
  await assert.rejects(read(other), unavailable);
  const original = launch.objectType;
  launch.objectType = original.replace(deployment.packages.launchpad.originalPackageId, other);
  await assert.rejects(read(TRADE_LAUNCH_ID), unavailable);
  launch.objectType = original.replace(SUI_COIN_TYPE, USDC_COIN_TYPE);
  await assert.rejects(read(TRADE_LAUNCH_ID), unavailable);
  launch.objectType = original;
  launch.owner.kind = GrpcTypes.Owner_OwnerKind.ADDRESS;
  await assert.rejects(read(TRADE_LAUNCH_ID), unavailable);
  launch.owner.kind = GrpcTypes.Owner_OwnerKind.SHARED;
  launch.objectId = other;
  await assert.rejects(read(other), unavailable);
});

test("mainnet checkpoint, timestamp and freshness are mandatory at read and quote time", async (t) => {
  const { read, quote, headers } = await fixture(t);
  const market = await read(TRADE_LAUNCH_ID);
  const old = new Date(Date.now() - 60_000).toISOString();
  assert.throws(() => quote({ ...market, asOf: old }, "buy", "1"), unavailable);
  for (const key of ["x-sui-chain-id", "x-sui-checkpoint-height", "x-sui-timestamp"] as const) {
    const previous = headers[key];
    headers[key] = key === "x-sui-timestamp" ? old : "invalid";
    await assert.rejects(read(TRADE_LAUNCH_ID), unavailable);
    headers[key] = previous;
  }
});

for (const lifecycle of ["OpeningRound", "MigrationReady", "Migrated"] as const) {
  test(lifecycle + " can be identified but cannot produce a curve quote", async (t) => {
    const { read, quote } = await fixture(t, { lifecycle });
    const market = await read(TRADE_LAUNCH_ID);
    assert.equal(market.lifecycle, lifecycle);
    assert.throws(() => quote(market, "buy", "1"), unavailable);
    assert.throws(() => quote(market, "sell", "1"), unavailable);
  });
}
