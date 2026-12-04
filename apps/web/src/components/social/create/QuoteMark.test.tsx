import assert from "node:assert/strict";
import test from "node:test";
import { renderToString } from "react-dom/server";

import { readFileSync } from "#web/test/css-design-px.ts";

import { QuoteMark } from "./QuotePicker";

// Read in design px (rem written back, `css-design-px.ts`). The runner applies no CSP, so the size must not depend on a style attribute the site would drop: it is a data attribute,
// and the module stylesheet gives `--qmark` its value for each.
const css = readFileSync(new URL("./create.module.css", import.meta.url), "utf8");

test("a quote mark's size is a data attribute with one rule per size, not a style attribute", () => {
  for (const size of [18, 24, 28, 34] as const) {
    const html = renderToString(<QuoteMark size={size} symbol="SUI" />);
    assert.match(html, new RegExp(`data-size="${size}"`));
    assert.doesNotMatch(html, / style="/);
  }
  assert.match(css, /\.cr-qmark\[data-size="18"\] \{ --qmark: 18px; \}/);
  assert.match(css, /\.cr-qmark\[data-size="28"\] \{ --qmark: 28px; \}/);
  assert.match(css, /\.cr-qmark\[data-size="34"\] \{ --qmark: 34px; \}/);
  // 24px is the base rule's own fallback.
  assert.match(css, /\.cr-qmark \{[^}]*width: var\(--qmark, 24px\)/);
});
