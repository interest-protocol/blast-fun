import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { window, document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PICKS_KEY, ForgetPeople } = await import("./forget-people.ts");

const SNOW = { key: "c:0x1::snow::SNOW", name: "Snow", face: { kind: "coin" } };
const KAI = { key: "p:kai", name: "Kai", face: { kind: "person" } };

test("a page erases the people an older version kept, and again when a tab still on that version writes them back", async (t) => {
  const { localStorage } = window;
  const olderTabWrites = (picks: string) => {
    localStorage.setItem("blast.recents", JSON.stringify(["Meridian", "kai"]));
    localStorage.setItem(PICKS_KEY, picks);
  };
  const kept = () => [localStorage.getItem("blast.recents"), localStorage.getItem(PICKS_KEY)];
  olderTabWrites(JSON.stringify([KAI, SNOW]));
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<ForgetPeople />));
  t.after(() => act(async () => root.unmount()));
  assert.deepEqual(kept(), [null, JSON.stringify([SNOW])]);
  for (const [written, left] of [[[SNOW, KAI], [SNOW]], [[{ ...KAI, key: "c:kai" }, SNOW], [SNOW]], [[{ key: "c:kai", name: "Kai" }], []], [[null, { key: { toString: 1 } }, KAI, SNOW], [SNOW]], ["kai", []], [[SNOW], [SNOW]]] as const) {
    olderTabWrites(JSON.stringify(written));
    window.dispatchEvent(new window.StorageEvent("storage", { key: PICKS_KEY }));
    assert.deepEqual(kept(), [null, JSON.stringify(left)]);
  }
  olderTabWrites("kai");
  window.dispatchEvent(new window.StorageEvent("storage", { key: PICKS_KEY }));
  assert.deepEqual(kept(), [null, "[]"], "what can't be read goes too");
  const read = t.mock.method(window.Storage.prototype, "getItem");
  window.dispatchEvent(new window.StorageEvent("storage", { key: "blast.other" }));
  assert.equal(read.mock.callCount(), 0, "another key's change is no news");
});
