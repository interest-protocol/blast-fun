import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { JSDOM } from "jsdom";
import postcss from "postcss";

import { CURSOR_TINT_SCRIPT } from "./cursor-tint.ts";
import { HOME_PALETTES } from "./prefs.ts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const pictures: [string, string][] = [];
postcss.parse(read("cursor-images.gen.css")).walkDecls(/^--blast-cursor-/, ({ prop, value }) => { pictures.push([prop, value]); });

/** The colour a palette's own block gives `--pink`. */
function pinkOf(palette: string): string {
  let pink = "";
  postcss.parse(read("blast-ui.css")).walkRules((rule) => {
    if (!rule.selectors.some((selector) => selector.endsWith(`[data-applied-palette="${palette}"]`))) return;
    rule.each((node) => { if (node.type === "decl" && node.prop === "--pink") pink = node.value; });
  });
  return pink;
}

/** The page as the inline script meets it, already wearing another theme's cursors. */
function rootAfterTint(palette: string, pink: string): HTMLElement {
  const { window } = new JSDOM(`<div data-applied-palette="${palette}"></div>`, { runScripts: "outside-only" });
  const root = window.document.querySelector("div")!;
  const sheet = window.document.createElement("style");
  sheet.textContent = `div { --pink: ${pink}; ${pictures.map(([name, value]) => `${name}: ${value}`).join("; ")} }`;
  window.document.head.append(sheet);
  root.style.setProperty("--blast-cursor-arrow", "url(old)");
  Object.defineProperty(window.document, "currentScript", { value: { parentElement: root } });
  window.eval(CURSOR_TINT_SCRIPT);
  return root;
}

test("every theme but Blast Original paints all nine cursors in its own colour, and leaves no pink", () => {
  assert.equal(pictures.length, 9);
  for (const [name, picture] of pictures) assert.match(picture, /%23ff4c98/, name);
  for (const palette of [...HOME_PALETTES.dark, ...HOME_PALETTES.light].filter((name) => name !== "blast")) {
    const pink = pinkOf(palette);
    assert.match(pink, /^#[0-9a-f]{6}$/, `${palette} says its colour in full`);
    const { style } = rootAfterTint(palette, pink);
    for (const [name] of pictures) {
      const worn = style.getPropertyValue(name);
      assert.ok(worn.includes(pink.replace("#", "%23")), `${palette} ${name}`);
      assert.doesNotMatch(worn, /ff4c98|ff7db5|ff2f86/, `${palette} ${name}`);
    }
  }
  assert.equal(rootAfterTint("blast", "#ff4c98").style.length, 0, "Blast Original wears the pictures as they are");
});
