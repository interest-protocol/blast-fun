import assert from "node:assert/strict";
import test from "node:test";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";

import { isQuantumSigned, readCoinPublisher } from "./publisher.ts";

const quantum = new MLDSA65Keypair();
const normal = new Ed25519Keypair();
const bytes = new Uint8Array([1, 2, 3]);
const quantumSignature = (await quantum.signTransaction(bytes)).signature;
const normalSignature = (await normal.signTransaction(bytes)).signature;
const QUANTUM = quantum.toSuiAddress();
const NORMAL = normal.toSuiAddress();

test("only the sender's own quantum-safe signature counts", () => {
  assert.equal(isQuantumSigned(QUANTUM, [quantumSignature]), true);
  assert.equal(isQuantumSigned(NORMAL, [normalSignature]), false);
  assert.equal(isQuantumSigned(QUANTUM, [normalSignature, quantumSignature]), true, "a normal wallet paid the network fee");
  assert.equal(isQuantumSigned(NORMAL, [normalSignature, quantumSignature]), false, "a quantum wallet paid the network fee");
  assert.equal(isQuantumSigned(`0x${"9".repeat(64)}`, [quantumSignature]), true, "the address accepts another key");
  assert.equal(isQuantumSigned(QUANTUM, []), false);
});

const DIGEST = "ByN9BCxtGcUCd1Gn9a6rVYTN6nzCheUrksNyydQu1gKq";
const PACKAGE = `0x${"5".repeat(64)}`;
const COIN = `${PACKAGE}::qcat::QCAT`;

type Chain = Readonly<{ known?: boolean; published?: unknown; publish?: unknown }>;
function chain({ known = true, published = { type: "package", previousTransaction: DIGEST }, publish = { digest: DIGEST, sender: QUANTUM, signatures: [quantumSignature] } }: Chain = {}) {
  const asked: unknown[] = [];
  const core = {
    getCoinMetadata: async () => ({ coinMetadata: known ? { symbol: "QCAT" } : null }),
    getObjects: async ({ objectIds }: { objectIds: string[] }) => { asked.push(...objectIds); return { objects: [published] }; },
    getTransaction: async ({ digest }: { digest: string }) => { asked.push(digest); return { Transaction: publish }; },
  };
  return { asked, client: { core } as unknown as Pick<ClientWithCoreApi, "core"> };
}
const read = (client: Pick<ClientWithCoreApi, "core">) => readCoinPublisher(client, COIN, AbortSignal.timeout(1_000));

test("a coin is judged by the transaction that published its package", async () => {
  const { asked, client } = chain();
  assert.deepEqual(await read(client), { status: "quantum", digest: DIGEST });
  assert.deepEqual(asked, [PACKAGE, DIGEST]);
  assert.deepEqual(await read(chain({ publish: { digest: DIGEST, sender: NORMAL, signatures: [normalSignature] } }).client), { status: "ordinary" });
  assert.deepEqual(await read(chain({ known: false }).client), { status: "unknown_coin" });
});

test("a chain answer with a piece missing is an error, never a verdict", async () => {
  for (const missing of [
    { published: new Error("not found") },
    { published: { type: "package" } },
    { published: { type: `${PACKAGE}::qcat::QCAT`, previousTransaction: DIGEST } },
    { publish: null },
  ]) await assert.rejects(read(chain(missing).client));
});
