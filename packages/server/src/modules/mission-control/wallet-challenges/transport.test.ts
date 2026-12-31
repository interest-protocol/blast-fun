import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";

import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import { Secp256k1Keypair } from "@mysten/sui/keypairs/secp256k1";
import { Secp256r1Keypair } from "@mysten/sui/keypairs/secp256r1";
import { MultiSigPublicKey } from "@mysten/sui/multisig";
import {
  getZkLoginSignature,
  toZkLoginPublicIdentifier,
} from "@mysten/sui/zklogin";
import { aliasNode } from "../../../../test/fixtures/lib/alias-node.ts";
import { createSuiPersonalMessageVerifier } from "./service.ts";

/** The scheme flag and the 64 signature bytes, as a caller sends them when the public key is left off. */
function withoutPublicKey(signature: string): string {
  return Buffer.from(signature, "base64").subarray(0, 65).toString("base64");
}

const NODE_DOWN = { core: { verifySignature: async () => { throw new Error("node down"); } } } as never;

test("the key an address began with proves it until the chain says that it was replaced", async () => {
  const signer = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(19));
  const replacement = MLDSA65Keypair.fromSecretKey(new Uint8Array(32).fill(20)).toSuiAddress();
  const address = signer.toSuiAddress();
  const message = new TextEncoder().encode("synthetic wallet proof");
  const { signature } = await signer.signPersonalMessage(message);
  const proves = (client: ReturnType<typeof aliasNode>) => createSuiPersonalMessageVerifier({ clients: [client] })(message, signature, address);
  assert.equal(await proves(aliasNode()), true, "never replaced");
  assert.equal(await proves(aliasNode({ [address]: [address, replacement] })), true, "a second key was added");
  assert.equal(await proves(aliasNode({ [address]: [replacement] })), false, "replaced");
  await assert.rejects(proves(NODE_DOWN), /node down/, "nobody can say, so it is neither right nor wrong");
});

test("the second node is asked only when the first cannot answer", async () => {
  const signer = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(19));
  const replacement = MLDSA65Keypair.fromSecretKey(new Uint8Array(32).fill(20)).toSuiAddress();
  const address = signer.toSuiAddress();
  const message = new TextEncoder().encode("synthetic wallet proof");
  const { signature } = await signer.signPersonalMessage(message);
  const failing = (error: Error) => ({ core: { verifySignature: async () => { throw error; } } }) as never;
  const unasked = failing(new Error("the second node was asked"));
  const proves = (...clients: ReturnType<typeof aliasNode>[]) => createSuiPersonalMessageVerifier({ clients })(message, signature, address);
  assert.equal(await proves(NODE_DOWN, aliasNode()), true);
  assert.equal(await proves(NODE_DOWN, aliasNode({ [address]: [replacement] })), false, "the second node knows of the replacement too");
  assert.equal(await proves(aliasNode({ [address]: [replacement] }), aliasNode()), false, "a refusal is final");
  assert.equal(await proves(aliasNode(), unasked), true);
  await assert.rejects(proves(failing(Object.assign(new Error("bad input"), { code: "INVALID_ARGUMENT" })), aliasNode()), /bad input/, "a refused input is final");
  await assert.rejects(proves(NODE_DOWN, failing(new Error("also down"))), /node down/, "nobody could say");
});

test("a signature that no key made over these words is refused without calling the node", async () => {
  const signer = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(19));
  const { signature } = await signer.signPersonalMessage(new TextEncoder().encode("synthetic wallet proof"));
  const verify = createSuiPersonalMessageVerifier({
    baseUrls: ["http://127.0.0.1:1"],
    fetch: async () => assert.fail("a wrong signature never reaches the node"),
  });
  assert.equal(await verify(new TextEncoder().encode("other words"), signature, signer.toSuiAddress()), false);
});

test("regression (Slush quantum-safe key): another key's proof counts only where the chain accepts that key", async () => {
  const address = `0x${"1".repeat(64)}`;
  const message = new TextEncoder().encode("synthetic wallet proof");
  const down = createSuiPersonalMessageVerifier({ clients: [NODE_DOWN] });
  for (const signer of [MLDSA65Keypair.fromSecretKey(new Uint8Array(32).fill(20)), Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(21))]) {
    const { signature } = await signer.signPersonalMessage(message);
    const accepted = createSuiPersonalMessageVerifier({ clients: [aliasNode({ [address]: [signer.toSuiAddress()] })] });
    assert.equal(await accepted(message, signature, address), true);
    assert.equal(await accepted(message, signature, `0x${"2".repeat(64)}`), false, "an address that never accepted the key");
    await assert.rejects(down(message, signature, address), /node down/, "an outage is not a wrong signature");
  }
});

test("a plain-key signature without its public key is not valid, and is counted by its kind only", async (t) => {
  const previousMetrics = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => {
    if (previousMetrics === undefined) delete process.env.MISSION_CONTROL_METRICS;
    else process.env.MISSION_CONTROL_METRICS = previousMetrics;
  });
  const lines: string[] = [];
  t.mock.method(console, "info", (line: string) => { lines.push(line); });
  const message = new TextEncoder().encode("synthetic wallet proof");
  const verify = createSuiPersonalMessageVerifier({ clients: [aliasNode()] });
  const secret = new Uint8Array(32).fill(19);
  const ed25519 = Ed25519Keypair.fromSecretKey(secret);
  const secp256k1 = Secp256k1Keypair.fromSecretKey(secret);
  const secp256r1 = Secp256r1Keypair.fromSecretKey(secret);
  const signedEd25519 = (await ed25519.signPersonalMessage(message)).signature;
  const signedSecp256k1 = (await secp256k1.signPersonalMessage(message)).signature;
  const signedSecp256r1 = (await secp256r1.signPersonalMessage(message)).signature;

  assert.equal(await verify(message, signedEd25519, ed25519.toSuiAddress()), true);
  assert.equal(await verify(message, signedSecp256k1, secp256k1.toSuiAddress()), true);
  assert.equal(await verify(message, signedSecp256r1, secp256r1.toSuiAddress()), true);
  assert.deepEqual(lines, []);

  assert.equal(await verify(message, withoutPublicKey(signedEd25519), ed25519.toSuiAddress()), false);
  assert.equal(await verify(message, withoutPublicKey(signedSecp256k1), secp256k1.toSuiAddress()), false);
  assert.equal(await verify(message, withoutPublicKey(signedSecp256r1), secp256r1.toSuiAddress()), false);
  // Every field but the time (30 is info): no address, message or signature.
  const counted = { metric: "wallet_challenge.verify", level: 30, at: "", error: "RangeError", outcome: "malformed" };
  assert.deepEqual(
    lines.map((line) => ({ ...JSON.parse(line), at: "" })),
    [
      { ...counted, scheme: "ED25519" },
      { ...counted, scheme: "Secp256k1" },
      { ...counted, scheme: "Secp256r1" },
    ],
  );
});

test(
  "plain and multisig zkLogin verification settle when the local RPC body stalls",
  { timeout: 5_000 },
  async () => {
    let calls = 0;
    let closed = 0;
    let contentType: string | undefined;
    const server = createServer((request, response) => {
      calls++;
      contentType = request.headers["content-type"];
      response.writeHead(200, {
        "Content-Type": "application/grpc-web+proto",
        "x-sui-chain-id": getBlastDeployment("mainnet").chainIdentifier,
        "x-sui-timestamp": new Date().toISOString(),
      });
      response.write(Buffer.from([0, 0, 0, 0, 5, 1]));
      request.once("close", () => {
        closed++;
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const issuer = "https://synthetic-issuer.test";
      const signature = getZkLoginSignature({
        inputs: {
          proofPoints: {
            a: ["1", "2", "3"],
            b: [
              ["1", "2"],
              ["3", "4"],
              ["5", "6"],
            ],
            c: ["1", "2", "3"],
          },
          issBase64Details: {
            value: Buffer.from(`"iss":"${issuer}",`).toString("base64url"),
            indexMod4: 0,
          },
          headerBase64: "synthetic",
          addressSeed: "1",
        },
        maxEpoch: 1,
        userSignature: new Uint8Array(97),
      });
      const publicKey = toZkLoginPublicIdentifier(1n, issuer, {
        legacyAddress: false,
      });
      const multisig = MultiSigPublicKey.fromPublicKeys({
        threshold: 1,
        publicKeys: [{ publicKey, weight: 1 }],
      });
      const port = (server.address() as { port: number }).port;
      const verify = createSuiPersonalMessageVerifier({
        baseUrls: [`http://127.0.0.1:${port}`],
        // Leave time for a cold connection before the response body stalls.
        timeoutMs: 1_000,
      });
      const message = new TextEncoder().encode("synthetic message");
      const proofs = [
        [signature, publicKey.toSuiAddress()],
        [
          multisig.combinePartialSignatures([signature]),
          multisig.toSuiAddress(),
        ],
      ] as const;
      for (const [index, [proof, address]] of proofs.entries()) {
        await assert.rejects(verify(message, proof, address), {
          message: /aborted due to timeout|timed out/,
        });
        const expectedCalls = index + 1;
        assert.equal(
          calls,
          expectedCalls,
          "Each proof reaches the SDK's RPC path",
        );
        assert.equal(contentType, "application/grpc-web-text");
        for (
          let attempt = 0;
          closed < expectedCalls && attempt < 100;
          attempt++
        ) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        assert.equal(
          closed,
          expectedCalls,
          "Each timeout closes its response socket",
        );
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
