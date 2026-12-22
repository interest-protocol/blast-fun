import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { rules } from "../../../test/fixtures/css-cascade.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const body = (css: string, selector: string) => {
  const found = rules(css).filter((rule) => rule.selector === selector && rule.media === "");
  assert.equal(found.length, 1, selector);
  return found[0]!.body;
};

test("the glass companions are set for light and both dark roots, and glass reads its faint ink", () => {
  const css = read("./blast-ui.css");
  const light = rules(css).find((rule) => rule.selector === "[data-blast-ui]" && rule.media === "" && /--tint-rgb: 15, 14, 19;/.test(rule.body))?.body ?? "";
  assert.match(light, /--glass-solid: var\(--card\);/);
  assert.match(light, /--glass-faint: var\(--faint\);/);
  const dark = rules(css).filter((rule) => /data-theme="dark"\]$|:not\(\[data-theme="light"\]\)$/.test(rule.selector) && /--tint-rgb: 255/.test(rule.body));
  assert.equal(dark.length, 2, "the system dark root and the chosen dark root");
  for (const rule of dark) {
    assert.match(rule.body, /--glass-solid: #212126;/);
    assert.match(rule.body, /--glass-faint: #7c7c84;/);
  }
  assert.match(body(css, "[data-blast-ui] :is(.k-glass, .k-glass-thick)"), /--faint: var\(--glass-faint\);/);
});
