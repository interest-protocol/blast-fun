import assert from "node:assert/strict";
import test from "node:test";
import { forgetCreation, pendingCreation, recordCreation } from "./creation-recovery.ts";

test("only a wallet's own pending creation survives a reload, without signing material", (t) => {
  const data = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const receipt = { request_id: crypto.randomUUID(), digest: "D".repeat(44) };
  const full = { ...receipt, transaction_bytes: "private" };
  recordCreation("alice", full);
  assert.deepEqual(pendingCreation("alice"), receipt);
  assert.equal(pendingCreation("bob"), null);
  assert.equal([...data.values()].join("").includes("private"), false);
  assert.throws(() => recordCreation("alice", receipt));
  forgetCreation("alice", { ...receipt, request_id: crypto.randomUUID() });
  assert.deepEqual(pendingCreation("alice"), receipt);
  forgetCreation("alice", receipt);
  assert.equal(pendingCreation("alice"), null);
});
