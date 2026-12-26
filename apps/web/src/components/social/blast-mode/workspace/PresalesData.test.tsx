import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceStore } from "./model";
import {
  encodeWorkspace,
  decodeWorkspace,
} from "@blast/core/modules/social/blast-workspace/codec.ts";

test("legacy Presales setup keeps exact saved fields and shared Coins anchors unchanged", () => {
  const store = createWorkspaceStore();
  const before = store.getSnapshot();
  assert.equal(Object.hasOwn(before.data.controls.Presales, "window"), false);
  const bytes = JSON.stringify(before);
  const restored = decodeWorkspace(bytes);
  assert.ok(restored.ok);
  assert.deepEqual(restored.workspace, before);
  assert.deepEqual(encodeWorkspace(restored.workspace), { ok: true, bytes });
  store.patchDataControls("Presales", {
    ...before.data.controls.Presales,
    window: "1h",
    page: 2,
    rows: 5,
  });
  assert.deepEqual(
    store.getSnapshot().data.controls.Coins,
    before.data.controls.Coins,
  );
});
