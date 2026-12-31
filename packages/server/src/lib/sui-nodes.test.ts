import assert from "node:assert/strict";
import test from "node:test";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { GrpcTypes } from "@mysten/sui/grpc";
import { toBase58 } from "@mysten/sui/utils";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";

import { processSingleton, takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import { createSuiPersonalMessageVerifier } from "@blast/server/modules/mission-control/wallet-challenges/service.ts";

import { signatureNodeCount } from "./sui-nodes.ts";

const OWNER = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(19));
const MESSAGE = new TextEncoder().encode("synthetic wallet proof");
/** Another chain in the form a node writes it. */
const OTHER_CHAIN = toBase58(new Uint8Array(32).fill(7));
const CURRENT = () => ({ "x-sui-chain-id": getBlastDeployment("mainnet").chainIdentifier, "x-sui-timestamp": new Date().toISOString() });

/** What a node sends: HTTP 200, the message and the gRPC status, in grpc-web text. */
function grpc(message: Uint8Array | null, headers: Record<string, string>, status = 0): Response {
  const frame = (flag: number, body: Uint8Array) => {
    const head = Buffer.alloc(5);
    head.writeUInt8(flag);
    head.writeUInt32BE(body.length, 1);
    return Buffer.concat([head, body]);
  };
  return new Response(Buffer.concat([...(message ? [frame(0, message)] : []), frame(0x80, Buffer.from(`grpc-status:${status}\r\n`))]).toString("base64"),
    { headers: { "Content-Type": "application/grpc-web-text+proto", ...headers } });
}

/** The answer to a signature check. */
function answers(isValid: boolean | null, headers: Record<string, string> = CURRENT(), status = 0): Response {
  return grpc(isValid === null ? null : GrpcTypes.VerifySignatureResponse.toBinary(
    GrpcTypes.VerifySignatureResponse.create({ isValid, addressAliasesChecked: true })), headers, status);
}

/** The answer to a question about the node itself. */
function info(chainId: string, ageMs = 0): Response {
  const at = Date.now() - ageMs;
  const seconds = BigInt(Math.floor(at / 1_000));
  const nanos = (at % 1_000) * 1e6;
  return grpc(GrpcTypes.GetServiceInfoResponse.toBinary(GrpcTypes.GetServiceInfoResponse.create({ chainId, timestamp: { seconds, nanos } })), {});
}

const NO_INFO = () => new Response("not here", { status: 400 });

/** The real client and SDK, on two nodes that answer as given; says which were asked. */
async function proves(first: () => Response, second: () => Response, firstInfo: () => Response = NO_INFO) {
  const asked: string[] = [];
  const verify = createSuiPersonalMessageVerifier({
    baseUrls: ["https://first.test", "https://second.test"],
    fetch: async (input) => {
      const { hostname, pathname } = new URL(input instanceof Request ? input.url : input);
      if (pathname.endsWith("/GetServiceInfo")) {
        asked.push("info");
        return firstInfo();
      }
      asked.push(hostname.split(".")[0]!);
      return hostname === "first.test" ? first() : second();
    },
  });
  const { signature } = await OWNER.signPersonalMessage(MESSAGE);
  return { proved: await verify(MESSAGE, signature, OWNER.toSuiAddress()), asked };
}

const BOTH = ["first", "second"];

test("a node on mainnet at its latest checkpoint decides alone", async () => {
  const unasked = () => assert.fail("the second node was asked");
  assert.deepEqual(await proves(() => answers(true), unasked), { proved: true, asked: ["first"] });
  assert.deepEqual(await proves(() => answers(false), unasked), { proved: false, asked: ["first"] });
  assert.deepEqual(await proves(() => answers(null, CURRENT(), 3), unasked), { proved: false, asked: ["first"] }, "the node itself refused the signature");
});

test("regression: a gateway's own HTTP error is not a wrong signature, and the second node decides", async () => {
  for (const status of [400, 412, 404, 429, 503]) {
    const gateway = () => new Response("bad gateway", { status, headers: CURRENT() });
    assert.deepEqual(await proves(gateway, () => answers(true)), { proved: true, asked: BOTH }, `HTTP ${status}`);
    assert.deepEqual(await proves(gateway, () => answers(false)), { proved: false, asked: BOTH }, `HTTP ${status}`);
    await assert.rejects(proves(gateway, gateway), /Sui node cannot answer/, "nobody could say");
  }
});

test("a node on another chain or far behind cannot decide", async () => {
  const unfit: Record<string, Record<string, string>> = {
    "another chain": { ...CURRENT(), "x-sui-chain-id": OTHER_CHAIN },
    behind: { ...CURRENT(), "x-sui-timestamp": new Date(Date.now() - 61_000).toISOString() },
  };
  for (const [name, headers] of Object.entries(unfit)) {
    // Neither the old key it would let in nor the owner it would refuse.
    assert.deepEqual(await proves(() => answers(true, headers), () => answers(false)), { proved: false, asked: BOTH }, name);
    assert.deepEqual(await proves(() => answers(false, headers), () => answers(true)), { proved: true, asked: BOTH }, name);
  }
});

test("a node whose provider leaves a header out, or spoils it, is asked once about itself, and then its verdict counts", async () => {
  const { "x-sui-chain-id": chain, "x-sui-timestamp": time } = CURRENT();
  const poor: Record<string, string>[] = [
    {}, { "x-sui-chain-id": chain }, { "x-sui-timestamp": time },
    { "x-sui-chain-id": "35834a8a", "x-sui-timestamp": time }, { "x-sui-chain-id": chain, "x-sui-timestamp": "now" }, { "x-sui-chain-id": "", "x-sui-timestamp": "" },
  ];
  const unasked = () => assert.fail("the second node was asked");
  for (const headers of poor) {
    for (const verdict of [true, false]) {
      assert.deepEqual(await proves(() => answers(verdict, headers), unasked, () => info(chain, 59_000)), { proved: verdict, asked: ["first", "info"] }, JSON.stringify(headers));
    }
  }
  for (const about of [
    () => info(OTHER_CHAIN), () => info(chain, 62_000), NO_INFO, () => grpc(new Uint8Array(), {}),
  ]) {
    for (const headers of poor) {
      assert.deepEqual(await proves(() => answers(false, headers), () => answers(true), about), { proved: true, asked: ["first", "info", "second"] }, `${about}`);
    }
  }
  await assert.rejects(proves(() => answers(false, {}), () => answers(false, {}), NO_INFO), /no service info/);
});

test("a header that did come is never overruled by what the node says about itself", async () => {
  const good = () => info(CURRENT()["x-sui-chain-id"]);
  const wrong: Record<string, string>[] = [{ "x-sui-chain-id": OTHER_CHAIN }, { "x-sui-timestamp": new Date(Date.now() - 120_000).toISOString() }];
  for (const headers of wrong) {
    assert.deepEqual(await proves(() => answers(false, headers), () => answers(true), good), { proved: true, asked: BOTH });
  }
});

test("a node's time in milliseconds is enough", async () => {
  const at = (ageMs: number) => ({ "x-sui-chain-id": CURRENT()["x-sui-chain-id"], "x-sui-timestamp-ms": String(Date.now() - ageMs) });
  assert.deepEqual(await proves(() => answers(false, at(0)), () => answers(true)), { proved: false, asked: ["first"] });
  assert.deepEqual(await proves(() => answers(false, at(61_000)), () => answers(true)), { proved: true, asked: BOTH });
});

test("a node that states two different times cannot decide", async () => {
  const twice = (apartMs: number) => ({ ...CURRENT(), "x-sui-timestamp-ms": String(Date.now() - apartMs) });
  assert.deepEqual(await proves(() => answers(false, twice(30_000)), () => answers(true), () => info(CURRENT()["x-sui-chain-id"])), { proved: true, asked: BOTH });
  const now = Date.now();
  const same = { ...CURRENT(), "x-sui-timestamp": new Date(now).toISOString().replace(/\.\d+Z$/, "Z"), "x-sui-timestamp-ms": String(now) };
  assert.deepEqual(await proves(() => answers(false, same), () => answers(true)), { proved: false, asked: ["first"] }, "one of them cut to the second");
});

/** Nodes that answer after `afterMs`, or never; says how long the check took. */
async function timed(timeoutMs: number, ...afterMs: readonly (number | null)[]) {
  const startedAt = performance.now();
  const verify = createSuiPersonalMessageVerifier({
    baseUrls: afterMs.map((_, node) => `https://${node}.test`),
    timeoutMs,
    fetch: async (input, init) => {
      const wait = afterMs[Number(new URL(input instanceof Request ? input.url : input).hostname.split(".")[0])]!;
      const signal = init?.signal ?? (input as Request).signal;
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        if (wait !== null) setTimeout(() => resolve(answers(true)), wait);
      });
    },
  });
  const { signature } = await OWNER.signPersonalMessage(MESSAGE);
  // The deadlines alone do not keep the process running.
  const running = setTimeout(() => {}, 10_000);
  const proved = await verify(MESSAGE, signature, OWNER.toSuiAddress()).catch(() => null);
  clearTimeout(running);
  return { proved, ms: performance.now() - startedAt };
}

test("regression: a sole node has the whole time, and two nodes share it", async () => {
  assert.equal((await timed(1_000, 700)).proved, true, "a sole node past half of the time");
  assert.equal((await timed(1_000, null, 300)).proved, true, "the second has what the silent first left");
  const none = await timed(600, null, null);
  assert.equal(none.proved, null);
  assert.ok(none.ms >= 500 && none.ms < 1_000, `both silent: ${none.ms} ms in all`);
});

test("regression: a refusal without Sui's own headers may be a gateway's, so the second node decides", async () => {
  const good = () => info(CURRENT()["x-sui-chain-id"]);
  const inHeaders = () => new Response("", { headers: { "Content-Type": "application/grpc-web-text+proto", "grpc-status": "3" } });
  for (const refusal of [() => answers(null, {}, 3), () => answers(true, {}, 3), inHeaders]) {
    assert.deepEqual(await proves(refusal, () => answers(true), good), { proved: true, asked: BOTH });
  }
  const own = () => new Response("", { headers: { "Content-Type": "application/grpc-web-text+proto", "grpc-status": "3", ...CURRENT() } });
  assert.deepEqual(await proves(own, () => answers(true)), { proved: false, asked: ["first"] }, "the node's own refusal");
});

test("the public node written without its port is the same node", async () => {
  let asked = 0;
  const verify = createSuiPersonalMessageVerifier({
    baseUrls: ["https://node.test", "https://node.test:443"],
    fetch: async () => { asked++; throw new TypeError("fetch failed"); },
  });
  const { signature } = await OWNER.signPersonalMessage(MESSAGE);
  await assert.rejects(verify(MESSAGE, signature, OWNER.toSuiAddress()), /fetch failed/);
  assert.equal(asked, 1);
});

test("the API can say how many separate nodes it asks", (t) => {
  // Bun runs every file in one process: the others find their own config again.
  const others = takeProcessSingleton("runtimeConfig");
  t.after(() => {
    takeProcessSingleton("runtimeConfig");
    if (others !== undefined) processSingleton("runtimeConfig", () => others);
  });
  const config = processSingleton<{ suiNodeUrl: string }>("runtimeConfig", () => ({ suiNodeUrl: "https://provider.test/key" }));
  assert.equal(signatureNodeCount(), 2);
  for (const suiNodeUrl of [SUI_MAINNET_GRPC_URL, "https://fullnode.mainnet.sui.io", "https://fullnode.mainnet.sui.io/"]) {
    config.suiNodeUrl = suiNodeUrl;
    assert.equal(signatureNodeCount(), 1, suiNodeUrl);
  }
});
