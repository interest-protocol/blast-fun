import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { JSDOM } from "jsdom";

import { type Rule, rules, specificity, higher } from "../../../test/fixtures/css-cascade.ts";

/**
 * Reduce Transparency and Increase Contrast turn glass solid (OA-31). This plays the cascade for a
 * glass dialog in each theme, each mode and each layout, over the kit and Blast UI sheets in both
 * chunk orders (#381 showed the order can flip), and checks the winning fill is the kit's opaque
 * fallback rather than the translucent `--layer-fill`. Out of scope: a CSS module class that paints
 * a translucent fill on the glass element itself (glass-solid.test.ts covers card and page fills
 * inside glass).
 */
type Features = Readonly<{ narrow: boolean; scheme: "light" | "dark"; transparency: boolean; contrast: boolean }>;

/** One media feature; an unknown one throws, since skipping it could hide a rule that wins. */
function feature(name: string, value: string, on: Features): boolean {
  if (name === "max-width") return on.narrow === Number.parseFloat(value) >= 760;
  if (name === "prefers-color-scheme") return on.scheme === value;
  if (name === "prefers-reduced-transparency") return on.transparency === (value === "reduce");
  if (name === "prefers-contrast") return on.contrast === (value === "more");
  if (name === "hover" || name === "pointer") return value === "hover" || value === "fine";
  throw new Error(`unknown media feature (${name}: ${value})`);
}

/** Whether one media query list (`a, b`) matches; a query it cannot read throws. */
function query(text: string, on: Features): boolean {
  return text.split(",").some((part) => {
    const negate = /^\s*not all and /.test(part);
    const rest = part.replace(/^\s*not all and /, "").replace(/\(([\w-]+)\s*:\s*([\w-]+)\)/g, "").replace(/\band\b/g, "").trim();
    if (rest) throw new Error(`unreadable media query: ${part.trim()}`);
    const met = [...part.matchAll(/\(([\w-]+)\s*:\s*([\w-]+)\)/g)].every(([, name, value]) => feature(name!, value!, on));
    return negate ? !met : met;
  });
}

/** Whether a rule's conditions hold; `@layer`, `@container` or any other wrapper throws rather than being skipped. */
function applies(rule: Rule, on: Features): boolean {
  return rule.conditions.every((condition) => {
    if (condition.startsWith("@supports")) return true;
    if (condition.startsWith("@media")) return query(condition.slice(6), on);
    throw new Error(`unknown condition ${condition} on ${rule.selector}`);
  });
}

const fill = (body: string) => [...body.matchAll(/(?:^|;)\s*background(?:-color)?\s*:([^;]*)/g)].at(-1)?.[1]?.trim();

const kit = rules(readFileSync(new URL("./kit/kit.css", import.meta.url), "utf8"));
// blast-ui.css has no fill rule for the glass element today, so its chunk-order case guards the future only.
const blast = rules(readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8"));

/** Selectors jsdom could not parse; none may name the kit's glass. */
const unparsed = new Set<string>();

/** Whether `glass` matches `selector`; a selector jsdom cannot parse never matches, and is recorded. */
function matches(glass: Element, selector: string): boolean {
  try {
    return glass.matches(selector);
  } catch {
    unparsed.add(selector);
    return false;
  }
}

/** The fill the cascade gives `.k-glass-thick.k-dialog` under a page root carrying `theme`. */
function winningFill(theme: string, on: Features, sheets: readonly (readonly Rule[])[]): string | undefined {
  const { document } = new JSDOM(`<div data-blast-ui="" data-theme="${theme}"><div class="k-glass-thick k-dialog" id="g"></div></div>`).window;
  const glass = document.getElementById("g")!;
  const candidates = sheets.flat().flatMap((rule) => {
    const value = fill(rule.body);
    if (!value) return [];
    const hits = rule.selector.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), value })).filter(({ selector }) => matches(glass, selector));
    // Conditions are read only for rules that paint the glass, and an unreadable one throws there.
    return hits.length && applies(rule, on) ? hits : [];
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
  assert.deepEqual([...unparsed].filter((selector) => selector.includes("k-glass")), [], "every selector naming the glass was read");
});
