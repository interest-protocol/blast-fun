import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceStore } from "./model";
import {
  decodeWorkspace,
  encodeWorkspace,
} from "@blast/core/modules/social/blast-workspace/codec.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { window } = installTestDom();
window.scrollTo = () => {};

test("Traders navigation saves an actor anchor independently of coin navigation", () => {
  const store = createWorkspaceStore();
  store.patchDataControls("Traders", {
    ...store.getSnapshot().data.controls.Traders,
    navigation: {
      scroll_top: 120,
      expanded_ids: ["c:maya"],
      anchor: { actor_key: "c:maya", index: 2, offset: -8 },
    },
  });
  const encoded = encodeWorkspace(store.getSnapshot());
  assert.ok(encoded.ok);
  const saved = decodeWorkspace(encoded.bytes);
  assert.ok(saved.ok);
  assert.deepEqual(saved.workspace.data.controls.Traders.navigation, {
    scroll_top: 120,
    expanded_ids: ["c:maya"],
    anchor: { actor_key: "c:maya", index: 2, offset: -8 },
  });
  assert.equal(saved.workspace.data.controls.Coins.navigation.scroll_top, 0);
});
