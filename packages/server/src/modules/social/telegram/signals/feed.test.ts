import assert from "node:assert/strict";
import test from "node:test";

import { launchpadEventBcs } from "@interest-protocol/blast-sdk/launchpad";
import { GrpcTypes } from "@mysten/sui/grpc";
import { toBase58 } from "@mysten/sui/utils";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { checkpointFrame, signedBody } from "./feed-frame.ts";
import { loopbackRelay, orderedFeed, runFeed } from "./feed.ts";
import { mainnet, popular, pump } from "./source-codec.ts";
import { createMarketSource, type MarketBatch } from "./source.ts";

const digest = toBase58(new Uint8Array(32).fill(5));
const sender = "0x" + "cd".repeat(32);
const launchId = "0x" + "12".repeat(32);
const coin = sender + "::coin::COIN";
const type =
  mainnet.packages.launchpad.originalPackageId +
  "::events::Migrated<" +
  coin +
  "," +
  SUI_COIN_TYPE +
  ">";
const contents = {
  value: launchpadEventBcs.Migrated.serialize({
    launch_id: launchId,
    meme_amount: 10n,
    quote_amount: 100n,
    disposed_meme: 0n,
    total_supply_after: 10000n,
  }).toBytes(),
};
const credentials = {
  BLAST_TELEGRAM_MARKET_PORT: "1234",
  BLAST_TELEGRAM_MARKET_TOKEN: "test-fixture",
  BLAST_TELEGRAM_MARKET_SIGNING_KEY: "a".repeat(64),
};

function sample(height = 10n) {
  return GrpcTypes.Checkpoint.create({
    digest: String(height),
    sequenceNumber: height,
    summary: {
      previousDigest: String(height - 1n),
      contentDigest: "contents",
      timestamp: { seconds: BigInt(Math.floor(Date.now() / 1000)), nanos: 0 },
    },
    contents: { digest: "contents", transactions: [{ transaction: digest, effects: "effects" }] },
    transactions: [
      {
        digest,
        effects: { digest: "effects", eventsDigest: "events", status: { success: true } },
        events: {
          digest: "events",
          events: [{ eventType: "ignored" }, { eventType: type, contents, sender }],
        },
      },
    ],
  });
}

test("all three mainnet origins preserve transaction and event order, quiet frames include no failed trades", () => {
  const data = sample();
  const tx = data.transactions[0];
  tx.events!.events.push(
    { eventType: pump + "::curve::TokensSold", sender, contents },
    { eventType: popular + "::curve::Created", sender, contents },
    { eventType: sender + "::curve::Created", sender, contents },
  );
  const rows = checkpointFrame(data, 10n).transactions;
  assert.equal(rows[0].digest, digest);
  assert.deepEqual(
    rows[0].events.map((row) => [row.index, row.venue]),
    [
      [1, "blast"],
      [2, "suipump"],
      [3, "popular"],
    ],
  );
  tx.effects!.status!.success = false;
  assert.deepEqual(checkpointFrame(data, 10n).transactions, []);
});

test("incomplete or inconsistent evidence never becomes a quiet checkpoint", () => {
  assert.throws(() => checkpointFrame(sample(), 11n));
  const edits: ((cp: GrpcTypes.Checkpoint) => void)[] = [
    (cp) => {
      cp.summary!.contentDigest = "wrong";
    },
    (cp) => {
      cp.contents!.transactions = [];
    },
    (cp) => {
      cp.transactions[0].digest = "different";
    },
    (cp) => {
      cp.transactions[0].effects!.digest = "different";
    },
    (cp) => {
      cp.transactions[0].events = undefined;
    },
    (cp) => {
      cp.transactions[0].events!.digest = "different";
    },
    (cp) => {
      cp.transactions[0].events!.events[1].contents = undefined;
    },
  ];
  for (const edit of edits) {
    const cp = sample();
    edit(cp);
    assert.throws(() => checkpointFrame(cp, 10n));
  }
});

test("oversized encoded frames announce incomplete coverage without leaking partial observations", () => {
  const cp = sample();
  cp.transactions[0].events!.events[1].contents = { value: new Uint8Array(800000) };
  const payload = signedBody(
    checkpointFrame(cp, 10n),
    credentials.BLAST_TELEGRAM_MARKET_SIGNING_KEY,
  );
  assert.ok(Buffer.byteLength(payload) < 1024);
  const frame = JSON.parse(JSON.parse(payload).frame);
  assert.equal(frame.complete, false);
  assert.deepEqual(frame.transactions, []);
});

test("reconnect deduplicates, repairs short gaps in order, and exposes unrepairable jumps", async () => {
  const sent: string[] = [];
  const reads: bigint[] = [];
  const observe = orderedFeed(
    async (cursor) => {
      reads.push(cursor);
      if (cursor === 14n) throw new Error("unavailable");
      return sample(cursor);
    },
    async (frame) => {
      sent.push(frame.checkpoint);
    },
  );
  const signal = new AbortController().signal;
  for (const n of [10n, 10n, 13n, 15n, 30n]) await observe(n, sample(n), signal);
  assert.deepEqual(sent, ["10", "11", "12", "13", "15", "30"]);
  assert.deepEqual(reads, [11n, 12n, 14n]);
  const wrong = sample(31n);
  wrong.summary!.previousDigest = "fork";
  await assert.rejects(observe(31n, wrong, signal));
  const stale = sample(31n);
  stale.summary!.timestamp!.seconds -= 20n;
  await assert.rejects(observe(31n, stale, signal));
});

function stream(chain: string) {
  function chunk(flag: number, data: Uint8Array) {
    const header = Buffer.alloc(5);
    header[0] = flag;
    header.writeUInt32BE(data.length, 1);
    return Buffer.concat([header, data]);
  }
  const bytes = GrpcTypes.SubscribeCheckpointsResponse.toBinary({
    cursor: 10n,
    checkpoint: sample(),
  });
  const body = Buffer.concat([chunk(0, bytes), chunk(128, Buffer.from("grpc-status: 0\r\n"))]);
  return new Response(body.toString("base64"), {
    headers: {
      "x-sui-chain-id": chain,
      "content-type": "application/grpc-web-text+proto",
    },
  });
}

test("gRPC fixture traverses a signed private POST and the existing receiver with zero external requests", async (t) => {
  const batches: MarketBatch[] = [];
  const stop = new AbortController();
  const receive = createMarketSource({
    token: credentials.BLAST_TELEGRAM_MARKET_TOKEN,
    signingKey: credentials.BLAST_TELEGRAM_MARKET_SIGNING_KEY,
    accept: async (batch) => {
      batches.push(batch);
    },
  });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    calls.push(String(input));
    if (String(input).startsWith("https://node.invalid/")) return stream(mainnet.chainIdentifier);
    assert.equal(init.redirect, "error");
    const result = await receive(new Request(input, init));
    stop.abort();
    return result;
  });
  await runFeed(
    "https://node.invalid",
    AbortSignal.any([stop.signal, AbortSignal.timeout(2000)]),
    loopbackRelay(credentials),
    () => stop.abort(),
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1], "http://127.0.0.1:1234/internal/telegram/market");
  assert.equal(batches[0].events[0].launchId, launchId);
  assert.equal(batches[0].events[0].kind, "migrated");
  assert.equal(batches[0].gap, true);
});

test("foreign chain and partial relay credentials cannot publish", async (t) => {
  assert.throws(() => loopbackRelay({}));
  assert.throws(() => loopbackRelay({ ...credentials, BLAST_TELEGRAM_MARKET_PORT: "8080/other" }));
  const stop = new AbortController();
  const transport = t.mock.method(globalThis, "fetch", async () => stream("testnet"));
  await runFeed(
    "https://node.invalid",
    AbortSignal.any([stop.signal, AbortSignal.timeout(2000)]),
    loopbackRelay(credentials),
    () => stop.abort(),
  );
  assert.equal(transport.mock.callCount(), 1);
});
