import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { colour, contrast, palettes } from "../../../test/fixtures/social/theme-colors.ts";
import { channels, contrastOf, GRID_CONTRAST, gridOn } from "./chart-colors.ts";

/** What a chart stands on: the page, or a card. */
const GROUNDS = ["--bg", "--card"];
const parts = (hex: string) => channels(`rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(", ")})`)!;

// The chart kept a dark theme's colours on Ethereum's blue: its grid was the strongest thing on it (Jose, 2026-12-26).
test("in every theme the grid is as faint, and words, lines and marks on the chart stand out", () => {
  const themes = palettes();
  assert.ok(themes.size >= 14);
  for (const [theme, values] of themes) for (const name of GROUNDS) {
    const ground = colour(values, name);
    const grid = contrastOf(channels(gridOn(parts(ground), parts(colour(values, "--ink"))))!, parts(ground));
    assert.ok(Math.abs(grid - GRID_CONTRAST) < .02, `${theme}: the grid on ${name} is ${grid.toFixed(3)}:1`);
    // Candles, price lines, rings, dollars and counts take the first two; axis numbers and level lines the third.
    for (const token of ["--coin-chart-up", "--coin-chart-down", "--muted"]) {
      const ratio = contrast(colour(values, token), ground);
      assert.ok(ratio >= 4.5, `${theme}: ${token} on ${name} is ${ratio.toFixed(2)}:1`);
    }
    // Your own mark's outer ring.
    assert.ok(contrast(colour(values, "--ink"), ground) >= 3, `${theme}: an own mark on ${name}`);
  }
});

test("in every theme a tag's words and a trader's icon read on their own fill", () => {
  const icons = [...readFileSync(new URL("../blast-ui/blocks/coin/wallet-concepts.module.css", import.meta.url), "utf8")
    .matchAll(/data-wallet-label="([\w-]+)"\] \{ color: var\((--[\w-]+)\); \}/g)].map(([, label, token]) => [label!, token!] as const);
  assert.ok(["deployer", "whale", "smart-money"].every((label) => icons.some(([each]) => each === label)));
  for (const [theme, values] of palettes()) {
    const card = colour(values, "--card");
    for (const token of ["--coin-chart-up", "--coin-chart-down", "--muted", "--ink"]) {
      const ratio = contrast(card, colour(values, token));
      assert.ok(ratio >= 4.5, `${theme}: a tag filled with ${token} is ${ratio.toFixed(2)}:1`);
    }
    for (const [label, token] of icons) {
      const ratio = contrast(colour(values, token), card);
      assert.ok(ratio >= 3, `${theme}: the ${label} icon is ${ratio.toFixed(2)}:1`);
    }
  }
});

test("a mixed colour reads as its channels, and an unreadable one as none", () => {
  assert.deepEqual(channels("color(srgb 1 0.5 0)"), [255, 127.5, 0]);
  assert.deepEqual(channels("rgb(1, 2, 3)"), [1, 2, 3]);
  assert.equal(channels("var(--ink)"), null);
});
