import assert from "node:assert/strict";
import test from "node:test";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { GrpcTypes } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";

import { createSuiPersonalMessageVerifier } from "@blast/server/modules/mission-control/wallet-challenges/service.ts";

const OWNER = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(19));
const MESSAGE = new TextEncoder().encode("synthetic wallet proof");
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
  const seconds = BigInt(Math.floor((Date.now() - ageMs) / 1_000));
  return grpc(GrpcTypes.GetServiceInfoResponse.toBinary(GrpcTypes.GetServiceInfoResponse.create({ chainId, timestamp: { seconds, nanos: 0 } })), {});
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
    "another chain": { ...CURRENT(), "x-sui-chain-id": "4c78adac" },
    behind: { ...CURRENT(), "x-sui-timestamp": new Date(Date.now() - 61_000).toISOString() },
  };
  for (const [name, headers] of Object.entries(unfit)) {
    // Neither the old key it would let in nor the owner it would refuse.
    assert.deepEqual(await proves(() => answers(true, headers), () => answers(false)), { proved: false, asked: BOTH }, name);
    assert.deepEqual(await proves(() => answers(false, headers), () => answers(true)), { proved: true, asked: BOTH }, name);
  }
});

test("a node whose provider leaves a header out is asked once about itself, and then decides", async () => {
  const { "x-sui-chain-id": chain, "x-sui-timestamp": time } = CURRENT();
  const left: Record<string, string>[] = [{}, { "x-sui-chain-id": chain }, { "x-sui-timestamp": time }];
  const unasked = () => assert.fail("the second node was asked");
  for (const headers of left) {
    for (const verdict of [true, false]) {
      assert.deepEqual(await proves(() => answers(verdict, headers), unasked, () => info(chain)), { proved: verdict, asked: ["first", "info"] });
    }
  }
  const unfit: Record<string, () => Response> = {
    "another chain": () => info("4c78adac"), behind: () => info(chain, 62_000), "a gateway's own error": NO_INFO, "nothing in it": () => grpc(new Uint8Array(), {}),
  };
  for (const [name, about] of Object.entries(unfit)) {
    assert.deepEqual(await proves(() => answers(false, {}), () => answers(true), about), { proved: true, asked: ["first", "info", "second"] }, name);
  }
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
