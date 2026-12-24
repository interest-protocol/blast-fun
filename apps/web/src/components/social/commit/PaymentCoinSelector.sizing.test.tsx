import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { JSDOM } from "jsdom";

const css = ["../../blast-ui/blast-ui.css", "../coins/coins.module.css", "./commit.module.css"]
  .map(path => readFileSync(new URL(path, import.meta.url), "utf8")).join("\n");

test("the shared picker search frame cannot shrink when its results fill the sheet", () => {
  const dom = new JSDOM('<div data-blast-ui><div class="tpSearch"><span><svg></svg></span><input aria-label="Search coins"></div></div>');
  try {
    const style = dom.window.document.createElement("style");
    style.textContent = css;
    dom.window.document.head.append(style);
    const wrapper = dom.window.getComputedStyle(dom.window.document.querySelector(".tpSearch")!);
    // The frame is the shared FieldGroup (edge, focus and input padding live in Controls.module.css); the picker owns only its height.
    assert.equal(wrapper.minHeight, "48px");
    assert.equal(wrapper.flexShrink, "0");
    assert.equal(dom.window.getComputedStyle(dom.window.document.querySelector("svg")!).width, "18px");
  } finally {
    dom.window.close();
  }
});
