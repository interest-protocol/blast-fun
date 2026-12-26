import assert from "node:assert/strict";
import test from "node:test";

import { decodeLaunchObject } from "@interest-protocol/blast-sdk/launchpad";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchObjectFixture } from "../../../../../../core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { curvePriceText } from "../price.ts";
import { createVenues } from "./index.ts";

const launchId = "0x" + "1".repeat(64);
const coinType = "0x" + "2".repeat(64) + "::cat::CAT";
const ref = { symbol: "CAT", coinType, launchId };
const coin = {
  ...ref,
  lifecycle: "Live" as const,
  decimals: 9,
  checkpoint: "21",
  asOf: new Date().toISOString(),
  launch: decodeLaunchObject(launchObjectFixture("live", { launchId, memeType: coinType })),
};
const quote = { input: "1", output: "10", minimum: "9.9", fee: "0.015 SUI" };
const catalog = { latest: async () => [ref], find: async () => [ref] };
const market = { read: async () => coin, quote: () => quote };
const meta = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};
function message(method: string, extra = {}) {
  return { jsonrpc: "2.0", id: 11, method, params: { _meta: meta, ...extra } };
}

function route() {
  const pair = {
    coinIn: { type: SUI_COIN_TYPE, amount: "1000000000n" },
    coinOut: { type: coinType, amount: "9007199254740993n" },
  };
  return {
    ...pair,
    routes: [{ ...pair, paths: [{ ...pair, poolId: launchId, protocolName: "BlastFun" }] }],
  };
}

test("MCP discovery, typed Blast queries and safe structured results", async () => {
  const venues = createVenues({ catalog, market });
  const discovery = await venues.request(message("server/discover"));
  assert.deepEqual(discovery, {
    jsonrpc: "2.0",
    id: 11,
    result: {
      resultType: "complete",
      supportedVersions: ["2026-07-28"],
      capabilities: { tools: {} },
    },
  });
  const reply = await venues.request(message("tools/list"));
  assert.ok("result" in reply && "tools" in reply.result);
  const names = reply.result.tools.map((tool) => tool.name);
  assert.deepEqual(names, [
    "blast_latest",
    "blast_find",
    "blast_market",
    "blast_quote",
    "aftermath_quote",
  ]);
  for (const tool of reply.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  assert.deepEqual(await venues.latest(), [ref]);
  assert.deepEqual(await venues.find("CAT"), [ref]);
  const info = await venues.read(launchId);
  assert.equal(info.coinType, coinType);
  assert.equal("launch" in info, false);
  assert.deepEqual(await venues.quote(launchId, "buy", "1"), quote);
  assert.deepEqual(await venues.preview(launchId, "buy", "1"), { market: info, quote });
  const raw = await venues.request(
    message("tools/call", { name: "blast_market", arguments: { launchId } }),
  );
  assert.ok("result" in raw && "structuredContent" in raw.result);
  assert.deepEqual(raw.result.structuredContent, info);
  assert.deepEqual(raw.result.content, [{ type: "text", text: JSON.stringify(info) }]);
});

test("unknown tools, protocol versions, malformed amounts and wallet fields cannot reach a provider", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail());
  const venues = createVenues({ catalog, market });
  const invalid = await venues.request(
    message("tools/list", {
      _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "1999-01-01" },
    }),
  );
  assert.ok("error" in invalid && invalid.error.code === -32022);
  for (const packet of [
    null,
    message("tools/list", { _meta: {} }),
    message("run"),
    message("tools/call", { name: "sign" }),
  ]) {
    assert.ok("error" in (await venues.request(packet)));
  }
  for (const args of [
    { coinType, amount: "1", address: launchId },
    { coinType: "CAT", amount: "1" },
    { coinType: SUI_COIN_TYPE, amount: "1" },
    ...["0", "1e5", "-2", "0.0000000001", "18446744073.709551616"].map((amount) => ({
      coinType,
      amount,
    })),
  ]) {
    const response = await venues.request(
      message("tools/call", { name: "aftermath_quote", arguments: args }),
    );
    assert.ok("result" in response && "isError" in response.result && response.result.isError);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("compare binds the exact asset, uses integer atoms and never sends wallet or Telegram metadata", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(url, "https://aftermath.finance/api/router/trade-route");
    assert.equal(init?.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.ok(init.signal);
    assert.deepEqual(init.headers, { "content-type": "application/json" });
    assert.deepEqual(JSON.parse(String(init.body)), {
      coinInType: SUI_COIN_TYPE,
      coinOutType: coinType,
      coinInAmount: "1000000000",
    });
    return Response.json(route());
  });
  const read = t.mock.fn(market.read);
  const venues = createVenues({ catalog, market: { ...market, read } });
  assert.deepEqual(await venues.compare(launchId, "1.0"), {
    market: {
      ...ref,
      lifecycle: coin.lifecycle,
      decimals: coin.decimals,
      checkpoint: coin.checkpoint,
      priceSui: curvePriceText(coin),
      asOf: coin.asOf,
    },
    coinType,
    symbol: "CAT",
    input: "1",
    blast: quote,
    aftermath: { output: "9007199.254740993", protocols: ["BlastFun"] },
  });
  assert.equal(read.mock.callCount(), 1);
  assert.equal(fetch.mock.callCount(), 1);
});

test("wrong pools, mismatched legs, invalid totals and oversized replies leave only the native quote", async (t) => {
  const wrongPool = route();
  wrongPool.routes[0].paths[0].poolId = "0x" + "9".repeat(64);
  const wrongLeg = route();
  wrongLeg.routes[0].paths[0].coinOut = { type: SUI_COIN_TYPE, amount: "1n" };
  const wrongTotal = route();
  wrongTotal.coinIn = { type: SUI_COIN_TYPE, amount: "1n" };
  const replies = [wrongPool, wrongLeg, wrongTotal, { padding: "x".repeat(131073), ...route() }];
  t.mock.method(globalThis, "fetch", async () => Response.json(replies.shift()));
  const venues = createVenues({ catalog, market });
  for (let i = replies.length; i > 0; i--) {
    const comparison = await venues.compare(launchId, "1");
    assert.deepEqual(comparison.blast, quote);
    assert.equal(comparison.aftermath, null);
  }
});

test("the venue server sheds excess requests and suppresses provider error details", async () => {
  const { promise, reject } = Promise.withResolvers<never>();
  const venues = createVenues({
    catalog: { ...catalog, latest: async () => promise },
    market,
    env: { BLAST_TELEGRAM_VENUE_CONCURRENCY: "1" },
  });
  const blocked = venues.request(message("tools/call", { name: "blast_latest" }));
  await assert.rejects(venues.read(launchId), { name: "VenueReadError" });
  reject(new Error("private provider details"));
  const response = await blocked;
  assert.ok("result" in response && "isError" in response.result && response.result.isError);
  assert.doesNotMatch(JSON.stringify(response), /private provider details/);
  assert.equal((await venues.read(launchId)).coinType, coinType);
});

test("split Aftermath quotes require the summed input and output to match the request", async (t) => {
  const result = route();
  const first = structuredClone(result.routes[0]);
  const second = structuredClone(first);
  first.coinIn.amount = "200000000n";
  second.coinIn.amount = "800000000n";
  first.coinOut.amount = "1n";
  second.coinOut.amount = "9007199254740992n";
  result.routes = [first, second];
  t.mock.method(globalThis, "fetch", async () => Response.json(result));
  const venues = createVenues({ catalog, market });
  assert.equal((await venues.aftermath(coinType, "1")).outputAtoms, "9007199254740993");
  second.coinOut.amount = "9007199254740991n";
  await assert.rejects(venues.aftermath(coinType, "1"), { name: "VenueReadError" });
});
