import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

import { CHART_COLORS, readChartColor } from "./chart-colors.ts";

test("every colour a chart draws with is set on its canvas, so gains, losses and locked lines stay apart", () => {
  const declared = new Map<string, string>();
  postcss.parse(readFileSync(new URL("./TradingViewChart.module.css", import.meta.url), "utf8"))
    .walkRules(".canvas", (rule) => rule.walkDecls(/^--chart-/, ({ prop, value }) => { declared.set(prop, value); }));
  const css = { color: "ink", getPropertyValue: (name: string) => declared.get(name) ?? "" };
  assert.deepEqual([...CHART_COLORS.keys()], ["--up", "--down", "--pink", "--pink-ink", "--muted", "--faint", "--hair"]);
  const colors = [...CHART_COLORS.keys()].map((token) => readChartColor(css, token));
  assert.equal(colors.includes("ink"), false, "a missing colour falls back to the text colour");
  assert.equal(new Set(colors).size, colors.length);
});
