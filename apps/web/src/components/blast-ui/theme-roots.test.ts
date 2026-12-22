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

/** What each palette sets itself, and under `*` what all but Blast's own share. */
function palettes() {
  const own = new Map<string, Map<string, string>>();
  postcss.parse(read("src/components/blast-ui/blast-ui.css")).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const palette = /^(?:\[data-blast-ui\])+\[data-applied-palette="([\w-]+)"\]$/.exec(selector)?.[1]
        ?? (selector === '[data-blast-ui][data-applied-palette]:not([data-applied-palette="blast"])' ? "*" : undefined);
      if (!palette) continue;
      const values = own.get(palette) ?? new Map<string, string>();
      own.set(palette, values);
      rule.each((node) => { if (node.type === "decl") values.set(node.prop, node.value); });
    }
  });
  const shared = own.get("*")!;
  own.delete("*");
  return { own, shared };
}

// `check-catalog-render.mjs` measures the drawn switch: its knob takes the same colour as these words.
test("in every palette the words on a primary button stand out from the accent", () => {
  const { own } = palettes();
  const all = [...HOME_PALETTES.dark, ...HOME_PALETTES.light];
  assert.deepEqual([...own.keys()].sort(), [...all].sort(), "the stylesheet and the picker name the same palettes");
  for (const palette of all) {
    const values = own.get(palette)!;
    const accent = values.get("--home-accent") ?? values.get("--pink-ink");
    const on = values.get("--home-on-accent") ?? values.get("--on-pink");
    assert.ok(accent && on, `${palette} names its accent and what sits on it`);
    assert.ok(contrast(accent, on) >= 4.5, `${palette}: ${on} on ${accent} is ${contrast(accent, on).toFixed(2)}:1`);
  }
});

/** A hex colour with `share` of another mixed in, as `color-mix(in srgb, ...)` does. */
function mix(ink: string, share: number, ground: string): string {
  const parts = (hex: string) => {
    const full = hex.length === 4 ? hex.replaceAll(/[\da-f]/gi, "$&$&") : hex;
    return [1, 3, 5].map((at) => parseInt(full.slice(at, at + 2), 16));
  };
  const over = parts(ground);
  return `#${parts(ink).map((part, i) => Math.round(part * share + over[i]! * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

// Mixed from the card, Daylight's chosen option was 1.01:1 against its own track: only the weight of the words told them apart.
test("in every palette the chosen option stands out from its track", () => {
  const { own, shared } = palettes();
  const thumb = /^color-mix\(in srgb, var\(--ink\) (\d+)%, var\(--track\)\)$/.exec(shared.get("--thumb") ?? "");
  assert.ok(thumb, "the shared fill is mixed from the track it sits on");
  let checked = 0;
  for (const [palette, values] of own) {
    const track = values.get("--track");
    const ink = values.get("--ink");
    if (palette === "blast" || !track || !ink) continue;
    const chosen = values.get("--thumb") ?? mix(ink, Number(thumb[1]) / 100, track);
    assert.ok(contrast(chosen, track) >= 1.2, `${palette}: ${chosen} on ${track} is ${contrast(chosen, track).toFixed(2)}:1`);
    checked += 1;
  }
  assert.ok(checked >= 10, `${checked} palettes name both colours`);
});

// In light themes the bolt on a card's dark Buy was deep blue on black, and a phone card's "17%" was pale pink on white.
test("what sits on a coin's picture is light in every light theme, and progress takes the theme's colour", () => {
  const { own } = palettes();
  const css = read("src/components/blast-ui/blast-ui.css");
  const light = HOME_PALETTES.light.map((palette) => `[data-applied-palette="${palette}"]`).join(", ");
  const block = css.slice(css.indexOf(`[data-blast-ui]:is(${light}) {\n  & :is(.gc-img, .lg-qb)`)).split("\n}")[0]!;
  const lift = /--c-pink-text: color-mix\(in srgb, var\(--home-accent\) (\d+)%, white\)/.exec(block);
  assert.ok(lift, "every light theme lifts the bolt");
  assert.match(block, /& \.gc-img \{ --c-up: var\(--on-art-up\); --c-down: var\(--on-art-down\); \}/);
  for (const palette of HOME_PALETTES.light) {
    const values = own.get(palette)!;
    const bolt = mix((values.get("--home-accent") ?? values.get("--pink-ink"))!, Number(lift[1]) / 100, "#ffffff");
    assert.ok(contrast(bolt, "#0a0a0d") >= 4.5, `${palette}: ${bolt}`);
  }
  assert.deepEqual(css.match(/.*data-ring.*--ring.*/g), ['[data-blast-ui][data-applied-palette]:not([data-applied-palette="blast"]) span[data-ring]:not([data-gold]) { --ring: var(--pink-text); }']);
});
