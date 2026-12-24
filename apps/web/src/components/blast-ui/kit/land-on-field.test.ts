import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

import { landOnField } from "./land-on-field.ts";

test("a field comes to the middle of the screen, clear of the header and the bottom bar, and takes the keyboard", (t) => {
  const { document } = installTestDom();
  document.body.innerHTML = '<div id="group"><button id="remove">Remove</button><input id="amount"></div><p id="line">Too many wallets</p>';
  const shown: unknown[] = [];
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value(this: HTMLElement, options: ScrollIntoViewOptions) { shown.push([this.id, options.block]); } });
  t.after(() => Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView"));

  landOnField(document.getElementById("group"));
  assert.equal(document.activeElement?.id, "amount");
  landOnField(document.getElementById("line"));
  assert.equal(document.activeElement?.id, "amount", "a line of text takes no focus");
  landOnField(document.getElementById("remove"));
  assert.equal(document.activeElement?.id, "remove");
  assert.deepEqual(shown, [["group", "center"], ["line", "center"], ["remove", "center"]]);
});

test("a field that opens a list opens it, and no other button is pressed", () => {
  const { document } = installTestDom();
  document.body.innerHTML = '<button id="coin" aria-haspopup="dialog">Select coin</button><button id="remove">Remove</button>';
  const pressed: string[] = [];
  for (const button of document.querySelectorAll("button")) button.addEventListener("click", () => pressed.push(button.id));
  landOnField(document.getElementById("coin"));
  landOnField(document.getElementById("remove"));
  assert.deepEqual(pressed, ["coin"]);
});
