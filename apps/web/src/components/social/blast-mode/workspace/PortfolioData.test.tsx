import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { createWorkspaceStore } from "./model";

const { window } = installTestDom();
window.scrollTo = () => {};

test("Portfolio navigation controls and row anchor round-trip without private holdings", async () => {
  const { encodeWorkspace, decodeWorkspace } = await import("@blast/core/modules/social/blast-workspace/codec.ts");
  const store = createWorkspaceStore();
  const controls = store.getSnapshot().data.controls.Portfolio;
  store.patchDataControls("Portfolio", { ...controls, tab: "presales", coins: { search: "KSTL", page: 2, hide_small: true }, presales: { search: "SALE", page: 3 }, navigation: { ...controls.navigation, scroll_top: 167, anchor: { row_id: "sale-position", index: 20, offset: -7 } } });
  const encoded = encodeWorkspace(store.getSnapshot());
  assert.equal(encoded.ok, true);
  if (!encoded.ok) return;
  const decoded = decodeWorkspace(encoded.bytes);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  assert.deepEqual(decoded.workspace.data.controls.Portfolio, store.getSnapshot().data.controls.Portfolio);
  assert.doesNotMatch(encoded.bytes, /balance|value_usd|committed_atoms/);
});
