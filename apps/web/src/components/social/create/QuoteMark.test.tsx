import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";

import { readFileSync } from "#web/test/css-design-px.ts";
import { readFileSync as readSource } from "node:fs";

import { QuoteMark } from "./QuotePicker";

// Read in design px (rem written back, `css-design-px.ts`). The runner applies no CSP, so the size must not depend on a style attribute the site would drop: it is a data attribute,
// and the module stylesheet gives `--qmark` its value for each.
const css = readFileSync(new URL("./create.module.css", import.meta.url), "utf8");

test("a quote mark's size is a data attribute with one rule per size, not a style attribute", () => {
  // The sizes the component accepts, read from its type: a new one with no CSS rule would fall back to 24 without a sound.
  const accepted = readSource(new URL("./QuotePicker.tsx", import.meta.url), "utf8").match(/size\?: ([\d |]+)\}/)![1]!.split("|").map((size) => Number(size.trim()));
  const SIZES = [18, 24, 28, 34] as const;
  assert.deepEqual(accepted, [...SIZES]);
  for (const size of SIZES) {
    if (size !== 24) assert.match(css, new RegExp(`\\.cr-qmark\\[data-size="${size}"\\] \\{ --qmark: ${size}px; \\}`));
  }
  for (const size of SIZES) {
    const html = renderToString(<QuoteMark size={size} symbol="SUI" />);
    assert.match(html, new RegExp(`data-size="${size}"`));
    assert.doesNotMatch(html, / style="/);
  }
  // 24px is the base rule's own fallback.
  assert.match(css, /\.cr-qmark \{[^}]*width: var\(--qmark, 24px\)/);
});
