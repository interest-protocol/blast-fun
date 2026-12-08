import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { JSDOM } from "jsdom";

import { type Rule, rules, specificity, higher } from "../../../test/fixtures/css-cascade.ts";

/**
 * Reduce Transparency and Increase Contrast turn glass solid (OA-31). This plays the cascade for a
 * glass dialog in each theme, each mode and each layout, over the kit and Blast UI sheets in both
 * chunk orders (#381 showed the order can flip), and checks the winning fill is the kit's opaque
 * fallback rather than the translucent `--layer-fill`.
 */
type Features = Readonly<{ narrow: boolean; scheme: "light" | "dark"; transparency: boolean; contrast: boolean }>;

/** Whether one media query list (`a, b`) matches, for the queries these sheets use. */
function query(text: string, on: Features): boolean {
  return text.split(",").some((part) => {
    const negate = /^\s*not all and /.test(part);
    const met = [...part.matchAll(/\(([\w-]+)\s*:\s*([\w-]+)\)/g)].every(([, name, value]) => {
      if (name === "max-width") return on.narrow === Number.parseFloat(value!) >= 760;
      if (name === "prefers-color-scheme") return on.scheme === value;
      if (name === "prefers-reduced-transparency") return on.transparency === (value === "reduce");
      if (name === "prefers-contrast") return on.contrast === (value === "more");
      if (name === "hover" || name === "pointer") return value === "hover" || value === "fine";
      return false;
    });
    return negate ? !met : met;
  });
}

const applies = (rule: Rule, on: Features) =>
  rule.conditions.every((condition) => condition.startsWith("@supports") || (condition.startsWith("@media") && query(condition.slice(6), on)));

const fill = (body: string) => [...body.matchAll(/(?:^|;)\s*background(?:-color)?\s*:([^;]*)/g)].at(-1)?.[1]?.trim();

const kit = rules(readFileSync(new URL("./kit/kit.css", import.meta.url), "utf8"));
const blast = rules(readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8"));

/** Whether `glass` matches `selector`; a selector jsdom cannot parse never matches. */
function matches(glass: Element, selector: string): boolean {
  try {
    return glass.matches(selector);
  } catch {
    return false;
  }
}

/** The fill the cascade gives `.k-glass-thick.k-dialog` under a page root carrying `theme`. */
function winningFill(theme: string, on: Features, sheets: readonly (readonly Rule[])[]): string | undefined {
  const { document } = new JSDOM(`<div data-blast-ui="" data-theme="${theme}"><div class="k-glass-thick k-dialog" id="g"></div></div>`).window;
  const glass = document.getElementById("g")!;
  const candidates = sheets.flat().flatMap((rule) => {
    const value = fill(rule.body);
    if (!value || !applies(rule, on)) return [];
    return rule.selector.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), value })).filter(({ selector }) => matches(glass, selector));
  });
  return candidates.reduce<(typeof candidates)[number] | undefined>((best, next) => (!best || higher(specificity(next.selector), specificity(best.selector)) >= 0 ? next : best), undefined)?.value;
}

const CASES = [false, true].flatMap((narrow) =>
  ([["light", "light"], ["dark", "dark"], ["system", "light"], ["system", "dark"]] as const).flatMap(([theme, scheme]) =>
    [[kit, blast], [blast, kit]].map((order) => ({ narrow, theme, scheme, order, name: `${theme}/${scheme} ${narrow ? "phone" : "desktop"}` })),
  ),
);

test("a light or dark glass dialog paints the opaque fallback under Reduce Transparency and Increase Contrast, in either chunk order", () => {
  for (const { narrow, theme, scheme, order, name } of CASES) {
    const base = { narrow, scheme, transparency: false, contrast: false };
    assert.match(winningFill(theme, base, order) ?? "", /--layer-fill/, `${name}: glass paints its layer`);
    for (const mode of [{ transparency: true }, { contrast: true }]) {
      const value = winningFill(theme, { ...base, ...mode }, order) ?? "";
      assert.match(value, /^var\(--c-raised/, `${name} ${JSON.stringify(mode)}: ${value}`);
    }
  }
});
