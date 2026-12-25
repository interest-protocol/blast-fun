import assert from "node:assert/strict";
import test from "node:test";

import { liveOwnedRefs, type OwnedObjectRefs } from "./owned-refs.ts";

const OWNER = `0x${"a".repeat(64)}`;
const CAP = `0x${"c".repeat(64)}`;
const held = (version: string, owner = OWNER) => ({ object_id: CAP, version, digest: `digest-${version}`, owner });

/** Answers each read with the next row, the last one from then on. */
function node(...rows: readonly (ReturnType<typeof held> | null)[]) {
  let reads = 0;
  const read: OwnedObjectRefs = async () => [rows[Math.min(reads++, rows.length - 1)]!];
  return { refs: () => liveOwnedRefs(read, [CAP], OWNER, new AbortController().signal), reads: () => reads };
}

test("a creation is built on the object as the node holds it now", async () => {
  const moved = node(held("13"));
  assert.deepEqual(await moved.refs(), [{ object_id: CAP, version: "13", digest: "digest-13" }]);
  assert.equal(moved.reads(), 1);

  // Just published: the first machine asked has not got it yet.
  const late = node(null, held("12"));
  assert.equal((await late.refs())[0]!.version, "12");
  assert.equal(late.reads(), 2);
});

test("an object that is gone, or held by another wallet, is refused by name; an outage is not", async () => {
  const refused = { code: "invalid_request", extra: { field: "coin", reason: "not_owned" } };
  await assert.rejects(node(null).refs(), refused);
  const elsewhere = node(held("13", `0x${"b".repeat(64)}`));
  await assert.rejects(elsewhere.refs(), refused);
  assert.equal(elsewhere.reads(), 1, "seen in another wallet: nothing to wait for");
  await assert.rejects(liveOwnedRefs(async () => { throw new Error("node down"); }, [CAP], OWNER, new AbortController().signal), { code: "service_unavailable" });
});
