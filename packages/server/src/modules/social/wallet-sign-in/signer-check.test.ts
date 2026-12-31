import assert from "node:assert/strict";
import test from "node:test";

import type { Pool } from "pg";

import { createAfterResponseScheduler, createRequestWork, requestWorkSignal, runWithRequestWork } from "@blast/server/lib/request-work.ts";
import { aliasNode } from "../../../../test/fixtures/lib/alias-node.ts";

import { createSignerChecks, createWalletSignerCheck } from "./signer-check.ts";

const ADDRESS = `0x${"a1".repeat(32)}`;
const NEW_KEY = `0x${"b2".repeat(32)}`;
const kept = () => aliasNode();
const replaced = () => aliasNode({ [ADDRESS]: [NEW_KEY] });
const down = () => ({ core: { getAddressAliases: async () => { throw new Error("node down"); } } }) as unknown as ReturnType<typeof aliasNode>;

test("a key is refused only when no node that answers still allows it", async () => {
  const check = (...clients: ReturnType<typeof aliasNode>[]) => createWalletSignerCheck({ clients })(ADDRESS, ADDRESS);
  assert.equal(await check(kept(), down()), true);
  assert.equal(await check(down(), kept()), true);
  assert.equal(await check(replaced(), replaced()), false);
  assert.equal(await check(replaced()), false);
  assert.equal(await check(replaced(), down()), false);
  assert.equal(await check(down(), replaced()), false);
  await assert.rejects(check(replaced(), kept()), /disagree/, "one of them is behind");
  await assert.rejects(check(down(), down()), /node down/);
  assert.equal(await createWalletSignerCheck({ clients: [replaced(), replaced()] })(NEW_KEY, ADDRESS), true);
});

/** A pool on which every write changes one row. */
const pool = () => {
  const client = { query: async () => ({ rows: [], rowCount: 1 }), release() {}, on() {}, off() {}, once() {}, removeListener() {} };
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
  for (let n = 0; n < 5; n++) assert.equal(request(), undefined);
  await turn();
  assert.equal(answers.length, 2);
  assert.deepEqual(signals, [undefined, undefined], "a page that stops waiting doesn't make the node look down");
  answers[0]!(true);
  await turn();
  request();
  await turn();
  assert.equal(answers.length, 3, "its place is free again");
});
