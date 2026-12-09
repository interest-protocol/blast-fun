import assert from "node:assert/strict";
import test from "node:test";

import { forgetToastForReload, keepToastForReload, takeToastAfterReload } from "./reload-toast.ts";

function memory(): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

test("a kept line shows once on the page the tab reloads into, and only while fresh", () => {
  const storage = memory();
  assert.equal(keepToastForReload(storage, "Slush unlinked.", 1_000), true);
  assert.equal(takeToastAfterReload(storage, 2_000), "Slush unlinked.");
  assert.equal(takeToastAfterReload(storage, 2_000), null, "shown once");

  keepToastForReload(storage, "Slush unlinked.", 1_000);
  assert.equal(takeToastAfterReload(storage, 1_000 + 31_000), null, "a stale line from an old reload is dropped");

  keepToastForReload(storage, "Slush unlinked.", 1_000);
  forgetToastForReload(storage);
  assert.equal(takeToastAfterReload(storage, 2_000), null, "a reload that did not happen leaves nothing behind");
});

test("blocked or broken storage keeps nothing and never throws", () => {
  const blocked = { setItem() { throw new Error("blocked"); }, getItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(keepToastForReload(blocked, "Slush unlinked."), false);
  assert.equal(keepToastForReload(undefined, "Slush unlinked."), false);
  assert.equal(takeToastAfterReload(blocked), null);
  const storage = memory();
  storage.setItem("blast:toast-after-reload", "{not json");
  assert.equal(takeToastAfterReload(storage), null);
});
