import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceStore } from "./model";
import {
  encodeWorkspace,
  decodeWorkspace,
} from "@blast/core/modules/social/blast-workspace/codec.ts";

test("Activity restores its window, opaque traversal and event anchor independently of Home", () => {
  const store = createWorkspaceStore();
  store.patchDataControls("Activity", {
    window: "1h",
    kinds: [],
    page: 2,
    rows: 10,
    cursors: [null, "opaque:+/=2"],
    navigation: {
      scroll_top: 90,
      expanded_ids: [],
      anchor: { entry_id: "a:150:2:3:1", index: 2, offset: -8 },
    },
  });
  const encoded = encodeWorkspace(store.getSnapshot());
  assert.ok(encoded.ok);
  const saved = decodeWorkspace(encoded.bytes);
  assert.ok(saved.ok);
  assert.equal(saved.workspace.data.controls.Activity.page, 2);
  assert.equal(
    saved.workspace.data.controls.Activity.cursors?.[1],
    "opaque:+/=2",
  );
  assert.equal(
    saved.workspace.data.controls.Activity.navigation.anchor?.entry_id,
    "a:150:2:3:1",
  );
  assert.equal(saved.workspace.data.controls.Coins.window, "24h");
});
const { installTestDom } = await import(
  "../../../../../test/fixtures/social/test-dom.ts"
);
const { window } = installTestDom();
window.scrollTo = () => {};
