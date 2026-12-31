import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { isSearchCommand, shortcutBlocked } from "./nav.ts";

installTestDom();

const press = (target: EventTarget, more: Partial<Parameters<typeof isSearchCommand>[0]> = {}) => isSearchCommand({
  key: "k", code: "KeyK", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target, ...more,
});

test("Cmd+K and Ctrl+K open Search, and other keys do not", () => {
  const { body } = document;
  assert.equal(press(body), true);
  assert.equal(press(body, { metaKey: false, ctrlKey: true }), true);
  assert.equal(press(body, { key: "л" }), true, "a Russian keyboard's K");
  assert.equal(press(body, { key: "t" }), false, "a Dvorak T stands on K's key");
  for (const more of [{ metaKey: false }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }, { defaultPrevented: true }]) {
    assert.equal(press(body, more), false, JSON.stringify(more));
  }
});

test("in a field Cmd+K still opens Search, and Ctrl+K stays the field's", (t) => {
  const field = document.body.appendChild(document.createElement("input"));
  t.after(() => field.remove());
  assert.equal(shortcutBlocked(field), true);
  assert.equal(press(field), true);
  assert.equal(press(field, { metaKey: false, ctrlKey: true }), false);
});

test("an open dialog keeps its keys", (t) => {
  const dialog = document.body.appendChild(document.createElement("div"));
  t.after(() => dialog.remove());
  dialog.setAttribute("aria-modal", "true");
  assert.equal(press(document.body), false);
  assert.equal(shortcutBlocked(document.body), true);
});
