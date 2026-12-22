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

/** The palettes a page root's selector reaches, or none when it names something else as well. */
function reached(selector: string): readonly string[] {
  const all = [...HOME_PALETTES.dark, ...HOME_PALETTES.light];
  const rest = selector.replace(/^(\[data-blast-ui\])+/, "");
  if (rest === '[data-theme="dark"][data-applied-palette]') return HOME_PALETTES.dark;
  if (rest === "" || rest === "[data-applied-palette]") return all;
  if (rest === '[data-applied-palette]:not([data-applied-palette="blast"])') return all.filter((palette) => palette !== "blast");
  if (!/^(:is\()?\[data-applied-palette="[^\]]+"\](, \[data-applied-palette="[^\]]+"\])*\)?$/.test(rest)) return [];
  return all.filter((palette) => rest.includes(`"${palette}"`));
}

/** Every token as `blast-ui.css` leaves it in each palette: the heavier selector wins, then the later rule. */
function palettes(): Map<string, Map<string, string>> {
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
function mix(ink: string, share: number, ground: string): string {
  const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const over = parts(ground);
  return `#${parts(ink).map((part, i) => Math.round(part * share + over[i]! * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

/** The `#rrggbb` a token or a value comes to in one palette. */
function colour(values: Map<string, string>, value: string): string {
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

/** What `blast-ui.css` gives a token on one root: the light tokens sit on `[data-blast-ui]`, the dark ones on its dark theme. */
function onRoot(selector: string, token: string): string {
  let value = "";
  postcss.parse(read("src/components/blast-ui/blast-ui.css")).walkRules((rule) => {
    if (rule.parent?.type === "root" && rule.selectors.includes(selector)) rule.walkDecls(token, (declaration) => { value = declaration.value; });
  });
  assert.ok(value, `${selector} sets ${token}`);
  return value;
}

// Every palette once shared two greys: on Ethereum's page the edge of an empty field was 1.99:1.
test("in every palette the edge of a field stands out from what is around it and from its own fill", () => {
  for (const [palette, values] of palettes()) {
    const root = (HOME_PALETTES.light as readonly string[]).includes(palette) ? "[data-blast-ui]" : '[data-blast-ui][data-theme="dark"]';
    const edge = colour(values, onRoot(root, "--control-field-boundary"));
    const fill = onRoot(root, "--control-field");
    for (const token of ["--bg", "--card", "--raised", "--track"]) {
      const ground = colour(values, token);
      // A dark field is a veil of white over whatever it sits on; a light one has its own colour.
      const veil = /^rgba\(255,255,255,(\.\d+)\)$/.exec(fill)?.[1];
      const inside = veil ? mix("#ffffff", Number(veil), ground) : colour(values, fill);
      for (const [side, other] of [["around", ground], ["inside", inside]] as const) {
        const ratio = contrast(edge, other);
        assert.ok(ratio >= 3, `${palette}: the edge on ${token}, ${side}, is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

// `check-catalog-render.mjs` measures the drawn switch: its knob takes the same colour as these words.
test("in every palette the words on a primary button stand out from the accent", () => {
  for (const [palette, values] of palettes()) {
    const accent = colour(values, values.has("--home-accent") ? "--home-accent" : "--pink-ink");
    const on = colour(values, values.has("--home-on-accent") ? "--home-on-accent" : "--on-pink");
    assert.ok(contrast(accent, on) >= 4.5, `${palette}: ${on} on ${accent} is ${contrast(accent, on).toFixed(2)}:1`);
  }
});

// Mixed from the card, the first light theme's chosen option was 1.01:1 against its own track: only the weight of the words told them apart.
test("in every palette the chosen option stands out from its track, and its words from it", () => {
  for (const [palette, values] of palettes()) {
    const chosen = colour(values, "--thumb");
    const track = colour(values, values.get("--seg-track") ?? "--track");
    assert.ok(contrast(chosen, track) >= 1.2, `${palette}: ${chosen} on ${track} is ${contrast(chosen, track).toFixed(2)}:1`);
    for (const words of ["--ink", "--ink-2"]) {
      const ratio = contrast(colour(values, words), chosen);
      assert.ok(ratio >= 4.5, `${palette}: ${words} on the chosen option is ${ratio.toFixed(2)}:1`);
    }
  }
});

// The open portfolio button and the coin you are on write a gain or a loss on the toolbar's chosen fill.
// The first light theme's Following filter was 1.01:1 apart on and off, because the palette never named the fill a button rests on.
test("in every palette a chosen toolbar button stands out from a resting one, and a gain and a loss read on it", () => {
  // Bitcoin once painted every chip on Home the same, chosen or not: a palette sets colours, never the look of a part.
  assert.doesNotMatch(read("src/components/blast-ui/blast-ui.css"), /\.k-chip\b/);
  for (const [palette, values] of palettes()) {
    const chosen = colour(values, "--toolbar-selected");
    // A toolbar button rests on `--toolbar-well`; a filter such as Following rests on `--raised`.
    for (const name of ["--toolbar-well", "--raised"]) {
      const resting = colour(values, name);
      assert.ok(contrast(chosen, resting) >= 1.17, `${palette}: ${chosen} beside ${name} ${resting} is ${contrast(chosen, resting).toFixed(2)}:1`);
    }
    for (const sign of ["--up", "--down"]) {
      const ratio = contrast(colour(values, sign), chosen);
      assert.ok(ratio >= 4.5, `${palette}: ${sign} on ${chosen} is ${ratio.toFixed(2)}:1`);
    }
  }
});

// Invites' Copy and a presale's star were near-black grey in every dark theme, beside controls in the theme's own colour.
test("in every dark palette a raised button is mixed from the palette, stands on its card and carries its words", () => {
  const drawn = palettes();
  for (const palette of HOME_PALETTES.dark) {
    const values = drawn.get(palette)!;
    for (const name of ["--c-btn-hi", "--c-btn-lo", "--c-track", "--c-track-hi", "--board-progress-track"]) {
      assert.doesNotMatch(values.get(name)!, /#/, `${name} is taken from the palette`);
      const fill = colour(values, name);
      const surface = colour(values, "--raised");
      assert.ok(contrast(fill, "#000000") > contrast(surface, "#000000"), `${palette}: ${name} ${fill} is lighter than the surface under it, ${surface}`);
      const ratio = contrast(colour(values, "--ink"), fill);
      assert.ok(ratio >= 4.5, `${palette}: --ink on ${name} ${fill} is ${ratio.toFixed(2)}:1`);
    }
  }
});

// Sell's red was 3.53:1 on its own open fill in the weakest theme.
test("in every palette Buy and Sell on Home read at rest, under the pointer and while open", () => {
  for (const [palette, values] of palettes()) for (const side of ["up", "down"]) for (const state of ["rest", "hover", "press"]) {
    const fill = colour(values, `--home-${side}-${state}`);
    const ratio = contrast(colour(values, `--${side}`), fill);
    assert.ok(ratio >= 4.5, `${palette}: ${side} on its ${state} fill ${fill} is ${ratio.toFixed(2)}:1`);
  }
});

// In light themes the bolt on a card's dark Buy was deep blue on black, and a phone card's "17%" was pale pink on white.
test("the Buy and the price line on a coin's picture are light in every light theme, and progress takes the theme's colour", () => {
  const css = read("src/components/blast-ui/blast-ui.css");
  const light = HOME_PALETTES.light.map((palette) => `[data-applied-palette="${palette}"]`).join(", ");
  const [, ...rules] = css.split(`[data-blast-ui]:is(${light}) {`);
  const block = rules.map((rule) => rule.split("\n}")[0]!).find((body) => body.includes("& :is(.gc-qb, .lg-qb)")) ?? "";
  const bolt = /& :is\(\.gc-qb, \.lg-qb\) \{ --c-pink-text: (.+); \}/.exec(block)?.[1];
  assert.ok(bolt, "every light theme lifts the bolt");
  // A trade that lands on the picture writes on the page's own ground, so the lift stops at the line.
  assert.match(block, /& \.k-art-fade ~ \.k-spark \{ --c-up: var\(--on-art-up\); --c-down: var\(--on-art-down\); --c-muted: var\(--on-art-muted\); \}/);
  assert.match(block, /no-preference\) \{\n    & \.hm-pop\[data-tier="big"\] \{ color: #fff; \}/);
  for (const palette of HOME_PALETTES.light) {
    const values = palettes().get(palette)!;
    assert.ok(contrast(colour(values, bolt), "#0a0a0d") >= 4.5, `${palette}: the bolt`);
    assert.ok(contrast(colour(values, "--c-up"), "#ffffff") >= 4.5, `${palette}: a big buy's words on its green`);
    for (const ground of ["--card", "--bg"]) {
      const ratio = contrast(colour(values, "--pink-text"), colour(values, ground));
      assert.ok(ratio >= 4.5, `${palette}: progress on ${ground} is ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(css.match(/.*data-ring.*--ring.*/g), ['[data-blast-ui][data-applied-palette]:not([data-applied-palette="blast"]) span[data-ring]:not([data-gold]) { --ring: var(--pink-text); }']);
});
