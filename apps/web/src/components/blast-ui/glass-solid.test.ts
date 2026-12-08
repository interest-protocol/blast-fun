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

/**
 * A popover is glass (Jose, 2026-12-08), so a sticky footer or fade inside it cannot paint the
 * card: in dark the card is darker than the glass and draws a band. These fills use
 * `--glass-solid`, an opaque colour that matches the glass in each theme.
 */
const FILLS = [
  ["../social/blast-mode/workspace/panels/ChartTrades.module.css", ".footer"],
  ["../social/blast-mode/workspace/panels/ChartTrades.module.css", ".footer::before"],
  ["../social/blast-mode/workspace/WorkspaceSignals.module.css", ".footer"],
] as const;

test("sticky footers and fades inside glass popovers paint the opaque glass companion, not the card", () => {
  for (const [path, selector] of FILLS) {
    const declarations = body(read(path), selector);
    assert.match(declarations, /background:[^;]*var\(--glass-solid\)/, `${path} ${selector}`);
    assert.doesNotMatch(declarations, /var\(--card\)/, `${path} ${selector}`);
  }
});

test("the glass companions are set for light and both dark roots, and glass reads its faint ink", () => {
  const css = read("./blast-ui.css");
  const light = rules(css).find((rule) => rule.selector === "[data-blast-ui]" && rule.media === "" && /--tint-rgb: 15, 14, 19;/.test(rule.body))?.body ?? "";
  assert.match(light, /--glass-solid: var\(--card\);/);
  assert.match(light, /--glass-faint: var\(--faint\);/);
  const dark = rules(css).filter((rule) => /data-theme="dark"\]$|:not\(\[data-theme="light"\]\)$/.test(rule.selector) && /--tint-rgb: 255/.test(rule.body));
  assert.equal(dark.length, 2, "the system dark root and the chosen dark root");
  for (const rule of dark) {
    assert.match(rule.body, /--glass-solid: var\(--raised\);/);
    assert.match(rule.body, /--glass-faint: #7c7c84;/);
  }
  assert.match(body(css, "[data-blast-ui] :is(.k-glass, .k-glass-thick)"), /--faint: var\(--glass-faint\);/);
});
