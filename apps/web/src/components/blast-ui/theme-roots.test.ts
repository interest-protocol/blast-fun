import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

import { defaultTheme } from "./default-theme.ts";
import { HOME_PALETTES } from "./prefs.ts";

const WEB = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, WEB), "utf8");

/**
 * A page root without a palette falls back to the shared tokens alone: another black, another
 * green, no accent. The 404, the error page, Telegram and every frame of `/dev/ui` shipped that
 * way, so a component could be approved in colours no trader ever sees.
 */
test("every page root names its theme and its palette together", () => {
  const roots = globSync("src/**/*.tsx", { cwd: WEB }).filter((path) => !/\.test\.tsx$/.test(path))
    .flatMap((path) => [...read(path).matchAll(/<\w+[^<>]*?\bdata-blast-ui=""(?:[^<>]|=>)*>/g)].map(([tag]) => ({ path, tag })));
  assert.ok(roots.length >= 3, "the app root, the last-resort error page and the catalog frame");
  for (const { path, tag } of roots) {
    const named = /data-applied-palette=/.test(tag) && /data-theme=/.test(tag);
    assert.ok(named || tag.includes("{...defaultTheme}"), `${path}: ${tag}`);
  }
  assert.deepEqual(Object.keys(defaultTheme), ["data-theme", "data-applied-palette"]);
});

test("the primary action has one flat fill, stated once", () => {
  const fills: string[] = [];
  for (const path of ["src/components/blast-ui/blast-ui.css", "src/components/blast-ui/kit/kit.css"]) {
    postcss.parse(read(path)).walkDecls((declaration) => {
      const selector = (declaration.parent as postcss.Rule).selector ?? "";
      if (declaration.prop === "--action-fill") fills.push(`${selector}: ${declaration.value}`);
      if (/\.k-btn\.pri$|\.btn-primary$|\.k-sw::before$|\.tab-ln-c$/.test(selector) && declaration.prop === "background") {
        assert.match(declaration.value, /^var\(--action-fill[,)]/, `${path} ${selector}`);
        assert.doesNotMatch(declaration.value, /gradient/, `${path} ${selector}`);
      }
    });
  }
  assert.deepEqual(fills, ["[data-blast-ui][data-applied-palette]: var(--home-accent)"]);
});

/** WCAG contrast between two `#rrggbb` colours. */
function contrast(a: string, b: string): number {
  const [high, low] = [a, b].map((hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, i) => sum + channel * [.2126, .7152, .0722][i]!, 0)).sort((x, y) => y - x);
  return (high! + .05) / (low! + .05);
}

test("in every palette a switch that is on, and the words on a primary button, stand out from the accent", () => {
  const own = new Map<string, Map<string, string>>();
  postcss.parse(read("src/components/blast-ui/blast-ui.css")).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const palette = /^(?:\[data-blast-ui\])+\[data-applied-palette="([\w-]+)"\]$/.exec(selector)?.[1];
      if (!palette) continue;
      const values = own.get(palette) ?? new Map<string, string>();
      own.set(palette, values);
      rule.each((node) => { if (node.type === "decl") values.set(node.prop, node.value); });
    }
  });
  const all = [...HOME_PALETTES.dark, ...HOME_PALETTES.light];
  assert.deepEqual([...own.keys()].sort(), [...all].sort(), "the stylesheet and the picker name the same palettes");
  for (const palette of all) {
    const values = own.get(palette)!;
    const accent = values.get("--home-accent") ?? values.get("--pink-ink");
    const on = values.get("--home-on-accent") ?? values.get("--on-pink");
    assert.ok(accent && on, `${palette} names its accent and what sits on it`);
    assert.ok(contrast(accent, on) >= 4.5, `${palette}: ${on} on ${accent} is ${contrast(accent, on).toFixed(2)}:1`);
  }
  const kit = read("src/components/blast-ui/kit/kit.css");
  const knobs = [...kit.matchAll(/\[aria-checked="true"\]>\.k-sw \.k-th\{([^}]*)translateX\(16px\)/g)].map(([, body]) => body!);
  assert.equal(knobs.length, 2, "the phone and desktop boards");
  for (const body of knobs) assert.match(body, /--c-knob:var\(--on-action[,)]/);
});
