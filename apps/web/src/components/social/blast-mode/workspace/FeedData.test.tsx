import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceStore } from "./model";
import {
  decodeWorkspace,
  encodeWorkspace,
} from "@blast/core/modules/social/blast-workspace/codec.ts";

test("Feed saves opaque page navigation and post inspection independently of Home", () => {
  const store = createWorkspaceStore();
  store.patchDataControls("Feed", {
    tab: "for_you",
    page: 2,
    rows: 10,
    cursors: [null, "eyJ2IjoxLCJyYW5rIjoxfQ"],
    navigation: {
      scroll_top: 120,
      expanded_ids: ["a:5000:1:0:0"],
      anchor: { entry_id: "a:5000:1:0:0", index: 2, offset: -8 },
    },
  });
  const encoded = encodeWorkspace(store.getSnapshot());
  assert.ok(encoded.ok);
  const saved = decodeWorkspace(encoded.bytes);
  assert.ok(saved.ok);
  assert.deepEqual(saved.workspace.data.controls.Feed, {
    tab: "for_you",
    page: 2,
    rows: 10,
    cursors: [null, "eyJ2IjoxLCJyYW5rIjoxfQ"],
    navigation: {
      scroll_top: 120,
      expanded_ids: ["a:5000:1:0:0"],
      anchor: { entry_id: "a:5000:1:0:0", index: 2, offset: -8 },
    },
  });
  assert.equal(saved.workspace.data.controls.Coins.navigation.scroll_top, 0);
});

const { installTestDom } = await import(
  "../../../../../test/fixtures/social/test-dom.ts"
);
const { window } = installTestDom();

window.scrollTo = () => {};
