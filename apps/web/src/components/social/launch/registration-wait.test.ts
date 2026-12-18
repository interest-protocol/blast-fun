import assert from "node:assert/strict";
import test from "node:test";

import { COIN_REGISTRY_ID } from "@interest-protocol/blast-sdk";
import { deriveObjectID, normalizeStructTag } from "@mysten/sui/utils";
import { ObjectError, type ClientWithCoreApi } from "@mysten/sui/client";

import { registeredOrSigned } from "./launch-publish-flow.ts";

const COIN = `0x${"a1".repeat(32)}::pip::PIP`;
const CURRENCY_ID = deriveObjectID(COIN_REGISTRY_ID, `0x2::coin_registry::CurrencyKey<${normalizeStructTag(COIN)}>`, new Uint8Array([0]));
const SIGNED = { objectId: `0x${"5".repeat(64)}`, initialSharedVersion: "9" };
const WAIT = { intervalMs: 1, attempts: 8 };

/** The registry as the fullnode answers it: unregistered for `after` reads, then shared; or a failed read. */
function registry(after: number | "never" | "error" | "unreadable") {
  let reads = 0;
  const client = { core: { async getObjects({ objectIds }: { objectIds: string[] }) {
    assert.deepEqual(objectIds, [CURRENCY_ID]);
    reads++;
    if (after === "error") throw new Error("fullnode unavailable");
    // The node answers, but can't say whether the entry exists: unknown, not "unregistered".
    if (after === "unreadable") return { objects: [new ObjectError("unknown", "read failed", { reason: "unknown" })] };
    if (after === "never" || reads <= after) return { objects: [new ObjectError("notFound", "not found", { reason: "notFound" })] };
    return { objects: [{ objectId: CURRENCY_ID, type: `0x2::coin_registry::Currency<${COIN}>`, owner: { $kind: "Shared", Shared: { initialSharedVersion: "21" } } }] };
  } } } as unknown as ClientWithCoreApi;
  return { client, reads: () => reads };
}

function signer() {
  let asked = 0;
  return { sign: async () => { asked++; return SIGNED; }, asked: () => asked };
}

const input = (client: ClientWithCoreApi, signal?: AbortSignal) => ({ api: { getAccessToken: async () => "token", ...(signal ? { signal } : {}) }, client });

test("the worker registers the coin while the launch waits: the creator is never asked to sign (#601)", async () => {
  const chain = registry(3);
  const { sign, asked } = signer();
  assert.deepEqual(await registeredOrSigned(input(chain.client), COIN, undefined, sign, WAIT), { objectId: CURRENCY_ID, initialSharedVersion: "21" });
  assert.equal(asked(), 0);
  assert.equal(chain.reads(), 4);
});

test("still unregistered after the wait: the creator is asked to sign once", async () => {
  const chain = registry("never");
  const { sign, asked } = signer();
  assert.deepEqual(await registeredOrSigned(input(chain.client), COIN, undefined, sign, WAIT), SIGNED);
  assert.equal(asked(), 1);
  assert.equal(chain.reads(), WAIT.attempts + 1, "one read, then one a second for the wait");
  // A registration this wallet already saved resumes at once, without waiting for the worker.
  const resumed = registry("never");
  const again = signer();
  const saved = { bytes: "AA==", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi", package: `0x${"1".repeat(64)}` };
  await registeredOrSigned(input(resumed.client), COIN, saved, again.sign, WAIT);
  assert.equal(resumed.reads(), 1);
  assert.equal(again.asked(), 1);
});

test("a registry that can't be read stops with nothing signed, and never skips registration", async () => {
  const chain = registry("error");
  const { sign, asked } = signer();
  await assert.rejects(registeredOrSigned(input(chain.client), COIN, undefined, sign, WAIT), (error: Error) => {
    assert.match(error.message, /^Couldn’t check whether your coin is registered yet, so nothing was signed\. Code: service_unavailable\.$/);
    return true;
  });
  assert.equal(asked(), 0);
  const unreadable = registry("unreadable");
  await assert.rejects(registeredOrSigned(input(unreadable.client), COIN, undefined, sign, WAIT), /nothing was signed/);
  assert.equal(unreadable.reads(), 1, "an unreadable entry stops at once, never waited out into a signature");
  assert.equal(asked(), 0);
  // Leaving the page mid-wait stops it too, with nothing signed.
  const waiting = registry("never");
  const controller = new AbortController();
  const stopped = registeredOrSigned(input(waiting.client, controller.signal), COIN, undefined, sign, { intervalMs: 50, attempts: 8 });
  setTimeout(() => controller.abort(new Error("left")), 10);
  await assert.rejects(stopped, /left/);
  assert.equal(asked(), 0);
});
