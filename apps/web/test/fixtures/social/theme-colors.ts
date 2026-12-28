import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import postcss from "postcss";

import { HOME_PALETTES } from "#web/components/blast-ui/prefs.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

/** WCAG contrast between two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [high, low] = [a, b].map((hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, i) => sum + channel * [.2126, .7152, .0722][i]!, 0)).sort((x, y) => y - x);
  return (high! + .05) / (low! + .05);
}

/** The palettes a page root's selector reaches, or none when it names something else as well. */
function reached(selector: string): readonly string[] {
  const all = [...HOME_PALETTES.dark, ...HOME_PALETTES.light];
  const rest = selector.replace(/^(\[data-blast-ui\])+/, "");
  if (rest === '[data-theme="dark"]' || rest === '[data-theme="dark"][data-applied-palette]') return HOME_PALETTES.dark;
  if (rest === "" || rest === "[data-applied-palette]") return all;
  if (rest === '[data-applied-palette]:not([data-applied-palette="blast"])') return all.filter((palette) => palette !== "blast");
  if (!/^(:is\()?\[data-applied-palette="[^\]]+"\](, \[data-applied-palette="[^\]]+"\])*\)?$/.test(rest)) return [];
  return all.filter((palette) => rest.includes(`"${palette}"`));
}

/** Every token as `blast-ui.css` leaves it in each palette: the heavier selector wins, then the later rule. */
export function palettes(): Map<string, Map<string, string>> {
  const rules: { weight: number; palettes: readonly string[]; rule: postcss.Rule }[] = [];
  postcss.parse(read("src/components/blast-ui/blast-ui.css")).walkRules((rule) => {
    if (rule.parent?.type !== "root") return;
    for (const selector of rule.selectors) {
      const weight = selector.split("[data-blast-ui]").length + Number(selector.includes("[data-applied-palette")) + Number(selector.includes(":not(")) + Number(selector.includes("[data-theme="));
      rules.push({ weight, palettes: reached(selector), rule });
    }
  });
  const drawn = new Map([...HOME_PALETTES.dark, ...HOME_PALETTES.light].map((palette) => [palette as string, new Map<string, string>()]));
  for (const { palettes: names, rule } of rules.sort((a, b) => a.weight - b.weight)) {
    for (const name of names) rule.each((node) => { if (node.type === "decl") drawn.get(name)!.set(node.prop, node.value); });
  }
  return drawn;
}

/** A hex colour with `share` of another mixed in, as `color-mix(in srgb, ...)` does. */
export function mix(ink: string, share: number, ground: string): string {
  const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const over = parts(ground);
  return `#${parts(ink).map((part, i) => Math.round(part * share + over[i]! * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

/** The `#rrggbb` a token or a value comes to in one palette. */
export function colour(values: Map<string, string>, value: string): string {
  if (value === "white") return "#ffffff";
  if (/^#[\da-f]{3}$/i.test(value)) return value.replaceAll(/[\da-f]/gi, "$&$&");
  if (/^#[\da-f]{6}$/i.test(value)) return value;
  const token = /^(?:var\()?(--[\w-]+)\)?$/.exec(value)?.[1];
  if (token) {
    const next = values.get(token);
    assert.ok(next, `${token} is set`);
    return colour(values, next);
  }
  const [, ink, share, ground] = /^color-mix\(in srgb,\s*(\S+) (\d+%|var\(--[\w-]+\)),\s*(\S+)\)$/.exec(value) ?? [];
  assert.ok(ink && share && ground, `${value} is a colour this test can read`);
  const percent = share.startsWith("var(") ? values.get(share.slice(4, -1)) : share;
  return mix(colour(values, ink), parseInt(percent!, 10) / 100, colour(values, ground));
}
