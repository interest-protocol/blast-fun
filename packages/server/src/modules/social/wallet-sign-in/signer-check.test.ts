import assert from "node:assert/strict";
import test from "node:test";

import { ObjectError } from "@mysten/sui/client";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import type { Pool } from "pg";

import { createAfterResponseScheduler, createRequestWork, requestWorkSignal, runWithRequestWork } from "@blast/server/lib/request-work.ts";
import { aliasNode } from "../../../../test/fixtures/lib/alias-node.ts";

import { createSignerChecks, createWalletSignerCheck } from "./signer-check.ts";

const ADDRESS = `0x${"a1".repeat(32)}`;
const NEW_KEY = `0x${"b2".repeat(32)}`;
const kept = () => aliasNode();
const replaced = () => aliasNode({ [ADDRESS]: [NEW_KEY] });
const down = () => ({ core: { getAddressAliases: async () => { throw new Error("node down"); } } }) as unknown as ReturnType<typeof aliasNode>;

test("a session's key is refused only when every node says so", async () => {
  const check = (signer: string, ...clients: ReturnType<typeof aliasNode>[]) => createWalletSignerCheck({ clients })(signer, ADDRESS);
  assert.equal(await check(ADDRESS, kept(), down()), true);
  assert.equal(await check(ADDRESS, down(), kept()), true);
  assert.equal(await check(ADDRESS, replaced(), replaced()), false);
  assert.equal(await check(NEW_KEY, replaced(), replaced()), true);
  // One of the two is wrong, or down: nobody can say yet.
  await assert.rejects(check(ADDRESS, replaced(), kept()), /disagree/);
  await assert.rejects(check(ADDRESS, replaced(), down()), /node down/);
  await assert.rejects(check(ADDRESS, down(), replaced()), /node down/);
  await assert.rejects(check(ADDRESS, down(), down()), { code: "SUI_NODES_DOWN" });
});

// Astra, 2026-12-31: the first node's "yes" gave a replaced key another day, and where a process has one node, its "no" was final.
test("regression: nodes that disagree settle nothing in either order, and one node alone ends no session", async () => {
  const check = (signer: string, ...clients: ReturnType<typeof aliasNode>[]) => createWalletSignerCheck({ clients })(signer, ADDRESS);
  await assert.rejects(check(ADDRESS, kept(), replaced()), /disagree/);
  await assert.rejects(check(NEW_KEY, replaced(), aliasNode({ [ADDRESS]: [ADDRESS] })), /disagree/);
  await assert.rejects(check(ADDRESS, replaced()), /alone/);
  assert.equal(await check(ADDRESS, kept()), true);
});

// Astra, 2026-12-31: a node without the list of keys named the old address alone, and the rightful new owner was signed out.
test("regression: a node that lacks the list of keys doesn't know, and the new owner stays signed in", async (t) => {
  const node = new SuiGrpcClient({ network: "mainnet", baseUrl: "https://node.example" });
  const read = t.mock.method(node.core, "getObjects", async ({ objectIds }: { objectIds: string[] }) => ({ objects: objectIds.map((id) => new ObjectError("NOT_FOUND", "not found", { reason: "notFound", objectId: id })) }));
  const check = (signer: string, ...clients: ReturnType<typeof aliasNode>[]) => createWalletSignerCheck({ clients })(signer, ADDRESS);
  await assert.rejects(check(NEW_KEY, node, down()), /list of keys/);
  await assert.rejects(check(NEW_KEY, node, node), /list of keys/);
  assert.equal(read.mock.callCount(), 3, "the SDK's own reading of an object that is not there");
  assert.equal(await check(NEW_KEY, node, replaced()), true);
  assert.equal(await check(ADDRESS, node), true, "a wallet that never replaced its key has no list");
});

/** A pool on which every write changes one row. */
const pool = () => {
  const client = { query: async () => ({ rows: [{ claim: "2026-10-03 12:00:15+00" }], rowCount: 1 }), release() {}, on() {}, off() {}, once() {}, removeListener() {} };
  return { connect: async () => client, query: client.query, options: {} } as unknown as Pool;
};
const due = { sessionId: "00000000-0000-4000-8000-000000000001", signer: ADDRESS, address: ADDRESS };
const turn = () => new Promise((resolve) => setTimeout(resolve, 5));

test("regression: slow nodes hold no request and at most the limit of checks, and a check outlives its request", async () => {
  const answers: ((allowed: boolean) => void)[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const check = createSignerChecks({
    limit: 2,
    signerAllowed: () => { signals.push(requestWorkSignal()); return new Promise((resolve) => { answers.push(resolve); }); },
  });
  const gone = AbortSignal.abort();
  const request = () => runWithRequestWork(createRequestWork(createAfterResponseScheduler()), () => check(pool(), due), gone);
  for (let n = 0; n < 5; n++) assert.deepEqual(request(), { nodesDown: false });
  await turn();
  assert.equal(answers.length, 2);
  assert.deepEqual(signals, [undefined, undefined], "a page that stops waiting doesn't make the node look down");
  answers[0]!(true);
  await turn();
  request();
  await turn();
  assert.equal(answers.length, 3, "its place is free again");
});

test("sessions nobody has time to check are let through while no node answers, and no longer", async () => {
  const world = { says: async (): Promise<boolean> => true };
  const check = createSignerChecks({ limit: 1, checkMs: 20, signerAllowed: () => world.says() });
  const nodesDown = async () => { check(pool(), due); await new Promise((resolve) => setTimeout(resolve, 40)); return check(pool(), due).nodesDown; };
  assert.equal(await nodesDown(), false);
  await turn();
  world.says = createWalletSignerCheck({ clients: [down(), down()] }).bind(null, ADDRESS, ADDRESS);
  assert.equal(await nodesDown(), true);
  await turn();
  world.says = () => new Promise(() => {});
  assert.equal(await nodesDown(), true, "a check that hangs ends before its claim does, and its place is free");
  await new Promise((resolve) => setTimeout(resolve, 40));
  world.says = createWalletSignerCheck({ clients: [replaced(), down()] }).bind(null, ADDRESS, ADDRESS);
  assert.equal(await nodesDown(), false, "one that answers can be asked about the others");
});
