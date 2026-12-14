import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test, { type TestContext } from "node:test";

import { launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import { GrpcTypes } from "@mysten/sui/grpc";
import { toBase58 } from "@mysten/sui/utils";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import {
  createTradeFixtureChain,
  TRADE_LAUNCH_ID,
  TRADE_MEME_TYPE,
} from "../../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { marketCoverage } from "./coverage.ts";
import { createSignalEngine } from "./engine.ts";
import { mainnet, observe, popular, pump } from "./source-codec.ts";
import { createMarketSource, type MarketBatch } from "./source.ts";
import type { SavedRule } from "./types.ts";

const token = "fixture";
const signingKey = "a".repeat(64);
const sender = "0x" + "ab".repeat(32);
const launchId = TRADE_LAUNCH_ID;
const coinType = TRADE_MEME_TYPE;
const digest = toBase58(new Uint8Array(32).fill(3));
const now = Date.now();
const event = (venue: string, type: string, bcs: string) => ({ venue, type, bcs, sender });
const blast = (name: string, bytes: string) =>
  event(
    "blast",
    mainnet.packages.launchpad.originalPackageId +
      "::events::" +
      name +
      "<" +
      coinType +
      "," +
      SUI_COIN_TYPE +
      ">",
    bytes,
  );
const checkpoint = (height: number, events: ReturnType<typeof event>[] = []) => ({
  version: 2,
  kind: "market",
  chain: mainnet.chainIdentifier,
  checkpoint: String(height),
  timestampMs: now,
  complete: true,
  transactions: events.length
    ? [{ position: 4, digest, events: events.map((value, index) => ({ ...value, index })) }]
    : [],
});
function signed(data: unknown, key = signingKey, auth = token) {
  const frame = JSON.stringify(data);
  const mac = createHmac("sha256", key)
    .update("launch-v1\n" + frame)
    .digest("base64");
  return new Request("https://fixture.invalid", {
    method: "POST",
    headers: { authorization: "Bearer " + auth },
    body: JSON.stringify({ frame, mac }),
  });
}
function fixture(baseUrl?: string) {
  const batches: MarketBatch[] = [];
  const receive = createMarketSource({
    token,
    signingKey,
    baseUrl,
    accept: async (batch) => {
      batches.push(batch);
    },
  });
  return { batches, receive };
}

test("authenticate original frame and reject stale, wrong chain, replay and over-limit input", async () => {
  const { receive, batches } = fixture();
  const data = checkpoint(1);
  assert.equal((await receive(signed(data, signingKey, "bad"))).status, 401);
  assert.equal((await receive(signed(data, "bad"))).status, 401);
  assert.equal((await receive(signed({ ...data, chain: "wrong" }))).status, 400);
  assert.equal((await receive(signed({ ...data, timestampMs: now - 60000 }))).status, 409);
  assert.equal((await receive(signed({ ...data, padding: "f".repeat(1024 * 1024) }))).status, 413);
  assert.equal((await receive(signed({ ...data, version: 1 }))).status, 202);
  assert.equal(batches.length, 0);
  assert.equal((await receive(signed(data))).status, 202);
  assert.equal((await receive(signed(data))).status, 409);
  await receive(signed(checkpoint(2)));
  await receive(signed(checkpoint(4)));
  await receive(signed({ ...checkpoint(5), complete: false }));
  assert.deepEqual(
    batches.map((row) => [row.checkpoint, row.complete, row.gap]),
    [
      [1, true, true],
      [2, true, false],
      [4, true, true],
      [5, false, true],
    ],
  );
});

const fees = {
  protocol_quote_fee: 3n,
  creator_quote_fee: 2n,
  creator_meme_fee: 0n,
  protocol_meme_fee: 0n,
};
const reserves = {
  launch_id: launchId,
  meme_reserve: 999n,
  real_quote_reserve: 9007199254740993n,
  ...fees,
};
const buy = blast(
  "Bought",
  launchpadEventBcs.Bought.serialize({
    ...reserves,
    quote_in: 102n,
    meme_out_gross: 9n,
    meme_out_net: 9n,
    quote_refund: 0n,
  }).toBase64(),
);
const sell = blast(
  "Sold",
  launchpadEventBcs.Sold.serialize({
    ...reserves,
    quote_out_gross: 101n,
    meme_in_gross: 9n,
    pending_burn: 1n,
  }).toBase64(),
);
const settle = blast(
  "OpeningRoundSettled",
  launchpadEventBcs.OpeningRoundSettled.serialize({
    launch_id: launchId,
    quote_amount: 0n,
    meme_amount: 9n,
    bids: 5n,
  }).toBase64(),
);
test("Blast exact reserve, net sale and collective purchase without false wallet attribution", async () => {
  const { receive, batches } = fixture();
  assert.equal((await receive(signed(checkpoint(10, [buy, settle, sell])))).status, 202);
  assert.equal(batches[0].complete, false);
  assert.deepEqual(
    batches[0].events.map((event) => event.kind),
    ["buy", "sell"],
  );
  const [purchase, sale] = batches[0].events;
  assert.equal(purchase.wallet, undefined);
  assert.equal(purchase.mist, "102");
  assert.equal(purchase.id, digest + ":0");
  assert.equal(purchase.liquidityMist, "9007199254740993");
  assert.equal(sale.mist, "96");
  assert.equal(sale.wallet, sender);
  assert.equal(sale.coinType, coinType);
  assert.equal(sale.symbol, "TOAD");
  assert.equal(sale.price, undefined);
});

test("ignore quote assets and spoofed packages, flag malformed BCS but retain valid neighbors", async () => {
  const { receive, batches } = fixture();
  const foreign = { ...buy, type: buy.type.replace(SUI_COIN_TYPE, coinType) };
  const spoof = {
    ...buy,
    type: buy.type.replace(mainnet.packages.launchpad.originalPackageId, pump),
  };
  const bytes = Buffer.concat([Buffer.from(buy.bcs, "base64"), Buffer.of(1)]).toString("base64");
  await receive(signed(checkpoint(2, [foreign, spoof, { ...buy, bcs: bytes }, sell])));
  assert.deepEqual(
    batches[0].events.map((row) => row.kind),
    ["sell"],
  );
  assert.equal(batches[0].complete, false);
});

const address = (value: string) => Buffer.from(value.slice(2), "hex");
function amounts(...values: number[]) {
  return Buffer.concat(values.map((n) => Buffer.from(bcs.u64().serialize(n).toBytes())));
}
const created = event(
  "suipump",
  pump + "::curve::CurveCreated",
  Buffer.concat([
    address(launchId),
    address(sender),
    bcs.string().serialize("Example").toBytes(),
    bcs.string().serialize("PUMP").toBytes(),
    Buffer.of(1, 0),
  ]).toString("base64"),
);
const purchased = event(
  "suipump",
  pump + "::curve::TokensPurchased",
  Buffer.concat([
    address(launchId),
    address(sender),
    amounts(500, 1000, 1, 2, 3, 4, 5),
    Buffer.of(0),
    amounts(950, 400, 950, 0),
  ]).toString("base64"),
);
const popularTrade = event(
  "popular",
  popular + "::curve::Traded",
  Buffer.concat([
    address(launchId),
    address(sender),
    Buffer.of(0),
    amounts(15, 1000, 1, 2),
    Buffer.of(0),
    amounts(10, 20, 30),
  ]).toString("base64"),
);

test("venue registry checks the original mainnet package and exact Move event", () => {
  // Types from blast-sniper test/fixtures/market-trades.json, independent of the registry.
  const native =
    "0x96a8523e464fdb6c1bb267404621cf47fcd3234d168b724b660995a420b439e3::curve::TokensPurchased";
  const quote =
    "0x12cef1403b5eaf1d03b8c34e8902dc0abe4b5496ed7727e0f05b3e244e056fc3::curve::TokensPurchased";
  const traded =
    "0x918d32f8a0b349584e96113ec425708374161d4798f8c28d63362602831b33ef::curve::Traded";
  assert.equal(observe({ ...purchased, type: native })?.kind, "buy");
  assert.equal(observe({ ...popularTrade, type: traded })?.kind, "sell");
  assert.equal(observe({ ...purchased, type: quote }), undefined);
  assert.equal(observe({ ...purchased, venue: "popular", type: native }), undefined);
  assert.equal(observe({ ...popularTrade, type: traded + "<" + coinType + ">" }), undefined);
});

test("native SuiPump creation metadata survives across checkpoints but never aliases a Popular curve", async () => {
  const { receive, batches } = fixture();
  await receive(signed(checkpoint(8, [created])));
  await receive(signed(checkpoint(9, [purchased, popularTrade])));
  assert.equal(batches[0].events[0].kind, "created");
  const [trade, bonded, other] = batches[1].events;
  assert.equal(trade.creator, sender);
  assert.equal(trade.symbol, "PUMP");
  assert.equal(trade.mist, "500");
  assert.equal(bonded.kind, "bonded");
  assert.equal(other.kind, "sell");
  assert.equal(other.mist, "15");
  assert.equal(other.creator, undefined);
  assert.equal(other.liquidityMist, undefined);
  assert.match(other.symbol, /^0x.*…/u);
});

function mockNode(t: TestContext, data: Uint8Array | ((index: number) => Uint8Array)) {
  const headers = {
    "content-type": "application/grpc-web-text+proto",
    "x-sui-chain-id": mainnet.chainIdentifier,
  };
  function chunk(flag: number, bytes: Uint8Array) {
    const header = Buffer.alloc(5);
    header[0] = flag;
    header.writeUInt32BE(bytes.length, 1);
    return Buffer.concat([header, bytes]);
  }
  let index = 0;
  return t.mock.method(globalThis, "fetch", async () => {
    const bytes = typeof data === "function" ? data(index++) : data;
    const body = Buffer.concat([chunk(0, bytes), chunk(128, Buffer.from("grpc-status: 0\r\n"))]);
    return new Response(body.toString("base64"), { headers });
  });
}

test("the ninth cold market marks the frame partial until its metadata is verified", async (t) => {
  const ids = Array.from({ length: 9 }, (_, i) => "0x" + Buffer.alloc(32, i + 1).toString("hex"));
  const trades = ids.map((id) => {
    const bytes = Buffer.from(popularTrade.bcs, "base64");
    address(id).copy(bytes);
    return { ...popularTrade, bcs: bytes.toString("base64") };
  });
  const transport = mockNode(t, (index) =>
    GrpcTypes.GetObjectResponse.toBinary({
      object: {
        objectId: ids[index],
        objectType: popular + "::curve::Curve<" + coinType + ">",
        owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 4n },
      },
    }),
  );
  const { receive, batches } = fixture("https://node.invalid");
  await receive(signed(checkpoint(1)));
  await receive(signed(checkpoint(2, trades)));
  assert.equal(transport.mock.callCount(), 8);
  assert.equal(batches[1].events.length, 9);
  assert.equal(batches[1].events.filter((e) => e.coinType === coinType).length, 8);
  assert.equal(batches[1].complete, false);
  assert.equal(batches[1].gap, true);
  await receive(signed(checkpoint(3, trades)));
  assert.equal(transport.mock.callCount(), 9);
  assert.equal(batches[2].complete, true);
  assert.equal(batches[2].gap, false);
});

test("failed hydration blocks opening, windows and paper while direct alerts survive", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline");
  });
  const shared = blast(
    "LaunchShared",
    launchpadEventBcs.LaunchShared.serialize({
      launch_id: launchId,
      public_start_ms: BigInt(now),
    }).toBase64(),
  );
  const { receive, batches } = fixture("https://node.invalid");
  await receive(signed(checkpoint(1)));
  await receive(signed(checkpoint(2)));
  await receive(signed(checkpoint(3, [shared])));
  assert.equal(batches[2].complete, false);
  assert.equal(batches[2].gap, true);
  assert.deepEqual(batches[2].events, []);
  await receive(signed(checkpoint(4, [created, buy, settle, buy])));
  const hits: string[] = [];
  const rule = (
    id: string,
    condition: SavedRule["condition"],
    action: SavedRule["action"] = { kind: "notify" },
  ): SavedRule => ({
    id,
    condition,
    action,
    scope: { venues: ["blast", "suipump"] },
    createdAt: 1,
    state: "active",
  });
  const rules = [
    rule(
      "paper",
      { kind: "everyTrade" },
      { kind: "paperBuy", amount: "1", slippageBps: 100, count: 1, intervalMinutes: 0 },
    ),
    rule("creator", { kind: "creatorBuy" }),
    rule("volume", { kind: "volume", minutes: 1, minSui: "0.000000001" }),
    rule("opening", { kind: "open" }),
    rule("creation", { kind: "created" }),
    rule("trade", { kind: "everyTrade" }),
  ];
  const link = { accountId: "1", telegramId: "1", grantId: "1", address: sender, linkedAtMs: 1 };
  const engine = createSignalEngine({
    smart: new Set(),
    access: { deliveryAccess: async () => "ready" },
    store: {
      subscriptions: async () => rules.map((rule) => ({ rule, link })),
      enqueue: async ({ rule }) => {
        hits.push(rule.id);
        return true;
      },
    },
  });
  await engine.accept(batches[0]);
  await engine.accept(batches[1]);
  assert.equal(engine.healthy(), true);
  await engine.accept(batches[2]);
  assert.equal(engine.healthy(), false);
  await engine.accept(batches[3]);
  assert.equal(engine.healthy(), false);
  assert.deepEqual(hits, ["creation", "trade", "trade"]);
});

test("cold lookup binds Popular coin type to exact mainnet shared curve", async (t) => {
  const data = GrpcTypes.GetObjectResponse.toBinary({
    object: {
      objectId: launchId,
      objectType: popular + "::curve::Curve<" + coinType + ">",
      owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 4n },
    },
  });
  const transport = mockNode(t, data);
  const { receive, batches } = fixture("https://node.invalid");
  await receive(signed(checkpoint(9, [popularTrade])));
  await receive(signed(checkpoint(10, [popularTrade])));
  assert.equal(transport.mock.callCount(), 1);
  assert.equal(batches[0].events[0].coinType, coinType);
  assert.equal(batches[1].events[0].symbol, "TOAD");
});

test("Blast prices use the trade reserves and known supply, and a bonded pot does not mark the curve open", async (t) => {
  const chain = createTradeFixtureChain({ memeDecimals: 6 });
  const { object } = await chain.client.core.getObject({
    objectId: launchId,
    include: { content: true },
  });
  mockNode(
    t,
    GrpcTypes.GetObjectResponse.toBinary({
      object: {
        objectId: launchId,
        objectType: object.type.replace(/^0x[^:]+/, mainnet.packages.launchpad.originalPackageId),
        contents: { value: object.content },
        owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 4n },
      },
    }),
  );
  const { receive, batches } = fixture("https://node.invalid");
  const purchase = (reserve: bigint) =>
    blast(
      "Bought",
      launchpadEventBcs.Bought.serialize({
        ...reserves,
        real_quote_reserve: reserve,
        meme_reserve: 300_000_000_000_000n,
        quote_in: 1_000_000_000n,
        meme_out_gross: 9n,
        meme_out_net: 9n,
        quote_refund: 0n,
      }).toBase64(),
    );
  await receive(signed(checkpoint(11, [purchase(12_000_000_000_000n), settle])));
  assert.equal(batches[0].complete, true);
  const events = batches[0].events;
  assert.equal(events[0].price, "0.00005");
  assert.deepEqual(
    events.map((row) => row.kind),
    ["buy", "bonded"],
  );
  assert.equal(events[0].wallet, undefined);
  const below = fixture("https://node.invalid");
  await below.receive(signed(checkpoint(11, [purchase(1_000_000_000n), settle])));
  assert.equal(below.batches[0].complete, true);
  assert.deepEqual(
    below.batches[0].events.map((row) => row.kind),
    ["buy", "open"],
  );
});

test("a failed delivery does not advance the checkpoint cursor", async () => {
  let failed = true;
  const receive = createMarketSource({
    token,
    signingKey,
    previous: 1,
    accept: async (batch) => {
      assert.equal(batch.gap, false);
      if (failed) throw new Error("storage");
    },
  });
  assert.equal((await receive(signed(checkpoint(2)))).status, 503);
  failed = false;
  assert.equal((await receive(signed(checkpoint(2)))).status, 202);
});

test("a failed signed checkpoint fences rewinds and replacements until an exact retry", async () => {
  const attempts: MarketBatch[] = [];
  const receive = createMarketSource({
    token,
    signingKey,
    previous: 1,
    async accept(batch) {
      attempts.push(batch);
      if (attempts.length === 1) throw new Error("storage");
    },
  });
  const frame = checkpoint(4);
  assert.equal((await receive(signed(frame))).status, 503);
  assert.equal((await receive(signed(checkpoint(3)))).status, 409);
  assert.equal((await receive(signed({ ...frame, complete: false }))).status, 409);
  assert.equal((await receive(signed({ ...checkpoint(5), timestampMs: now - 1 }))).status, 409);
  assert.equal((await receive(signed(frame))).status, 202);
  assert.equal((await receive(signed(frame))).status, 409);
  assert.equal((await receive(signed(checkpoint(5)))).status, 202);
  assert.deepEqual(
    attempts.map(({ checkpoint, gap }) => [checkpoint, gap]),
    [
      [4, true],
      [4, true],
      [5, false],
    ],
  );
});

test("the next signed frame retries the failed one first and preserves coverage", async () => {
  const attempts: MarketBatch[] = [];
  const receive = createMarketSource({
    token,
    signingKey,
    previous: 1,
    async accept(batch) {
      attempts.push(batch);
      if (attempts.length < 3) throw new Error("storage");
    },
  });
  assert.equal((await receive(signed(checkpoint(2)))).status, 503);
  assert.equal((await receive(signed(checkpoint(3)))).status, 503);
  assert.equal((await receive(signed(checkpoint(3)))).status, 202);
  assert.deepEqual(
    attempts.map(({ checkpoint, gap }) => [checkpoint, gap]),
    [
      [2, false],
      [2, false],
      [2, false],
      [3, false],
    ],
  );
});

test("an expired failed frame is a gap and never retried", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const attempts: MarketBatch[] = [];
  const receive = createMarketSource({
    token,
    signingKey,
    previous: 1,
    async accept(batch) {
      attempts.push(batch);
      if (attempts.length === 1) throw new Error("storage");
    },
  });
  assert.equal((await receive(signed(checkpoint(2)))).status, 503);
  t.mock.timers.tick(15001);
  assert.equal((await receive(signed({ ...checkpoint(3), timestampMs: Date.now() }))).status, 202);
  assert.deepEqual(
    attempts.map(({ checkpoint, gap }) => [checkpoint, gap]),
    [
      [2, false],
      [3, true],
    ],
  );
});

test("receiver coverage counts commits across intervals, including a recovered write", async (t) => {
  const logs: string[] = [];
  t.mock.method(console, "info", (line: string) => logs.push(line));
  t.mock.timers.enable({ apis: ["Date"], now });
  let fail = true;
  const coverage = marketCoverage(async (batch) => {
    if (batch.checkpoint === 11 && fail) {
      fail = false;
      throw new Error("storage");
    }
  });
  const receive = createMarketSource({ token, signingKey, accept: coverage.commit });
  const post = async (n: number, complete = true) =>
    (await receive(signed({ ...checkpoint(n), complete }))).status;
  const report = () => {
    coverage.report();
    const data = JSON.parse(logs.at(-1)!);
    assert.equal(data.metric, "telegram.market.coverage");
    return [
      data.accepted,
      data.missing,
      data.incomplete,
      data.failures,
      data.lastCheckpoint,
      data.ageMs,
    ];
  };
  assert.deepEqual(report(), [0, 0, 0, 0, null, null]);
  assert.equal((await receive(signed({ ...checkpoint(8), version: 1 }))).status, 202);
  assert.equal((await receive(signed(checkpoint(9), "invalid"))).status, 401);
  assert.equal(await post(10), 202);
  assert.equal(await post(11), 503);
  assert.deepEqual(report(), [1, 0, 0, 1, 10, 0]);
  assert.equal(await post(12), 202);
  assert.equal(await post(12), 409);
  assert.deepEqual(report(), [2, 0, 0, 0, 12, 0]);
  assert.equal(await post(16, false), 202);
  assert.deepEqual(report(), [1, 3, 1, 0, 16, 0]);
  t.mock.timers.tick(60_000);
  assert.deepEqual(report(), [0, 0, 0, 0, 16, 60_000]);
  assert.ok(logs.every((line) => !line.includes("fixture") && !line.includes(signingKey)));
});
