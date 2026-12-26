import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { higher, rules, specificity, split } from "../../../../test/fixtures/css-cascade.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const sheet = (name: string) => rules(readFileSync(new URL(name, import.meta.url), "utf8"));
// The order BlastUiRoot loads them in: a tie goes to the later sheet.
const SHEETS = [...sheet("../blast-ui.css"), ...sheet("./kit.css")].filter((rule) => /\.k-btn|data-header-sign-in/.test(rule.selector));
const WIDTHS = { phone: "@media (max-width:760px)", desktop: "@media not all and (max-width:760px)" } as const;

/** What a browser would paint: the heaviest matching rule, the later one on a tie. */
function painted(width: keyof typeof WIDTHS, palette: string, attributes: string) {
  document.body.innerHTML = `<div data-blast-ui data-applied-palette="${palette}"><button ${attributes}>Buy</button></div>`;
  const button = document.querySelector("button")!;
  const winner = (property: string) => {
    const found = SHEETS.filter((rule) => rule.conditions.every((condition) => condition.replace(/:\s+/g, ":") === WIDTHS[width])).flatMap((rule) => {
      const value = new RegExp(`(?:^|;)\\s*${property}\\s*:([^;]*)`).exec(rule.body)?.[1]?.trim();
      if (!value) return [];
      return split(rule.selector).filter((selector) => !selector.includes("::") && button.matches(selector)).map((selector) => ({ value, weight: specificity(selector) }));
    });
    return found.reduce<(typeof found)[number] | undefined>((best, next) => !best || higher(next.weight, best.weight) >= 0 ? next : best, undefined)?.value ?? "";
  };
  return { fill: winner("background"), text: winner("color") };
}

/** The palette's accent, with or without the kit's own fallback for a page outside a theme root. */
function assertAccent({ fill, text }: ReturnType<typeof painted>) {
  assert.match(fill, /^var\(--action-fill[,)]/);
  assert.match(text, /^var\(--on-action[,)]/);
}

test("an action that cannot be pressed does not darken under the finger", () => {
  document.body.innerHTML = '<div data-blast-ui data-applied-palette="blast"></div>';
  const root = document.body.firstElementChild!;
  const darkens = (attributes: string) => {
    root.innerHTML = `<button ${attributes}>Buy</button>`;
    return SHEETS.some((rule) => /(?:^|;)\s*filter:\s*brightness/.test(rule.body) && split(rule.selector)
      .some((selector) => selector.includes(":active") && root.firstElementChild!.matches(selector.replaceAll(":active", ""))));
  };
  assert.equal(darkens('class="k-btn pri xl"'), true);
  for (const blocked of ["disabled", 'aria-disabled="true"', 'aria-disabled="true" aria-busy="true"']) assert.equal(darkens(`class="k-btn pri xl" ${blocked}`), false, blocked);
});

// The palette's accent outranked the kit's disabled grey, so an action nobody could press looked ready.
for (const width of ["phone", "desktop"] as const) for (const palette of ["blast", "dracula"]) {
  test(`a primary action that cannot be pressed is grey: ${width}, ${palette}`, () => {
    const look = (attributes: string) => painted(width, palette, attributes);
    assertAccent(look('class="k-btn pri xl"'));
    for (const blocked of ["disabled", 'aria-disabled="true"']) {
      const { fill, text } = look(`class="k-btn pri xl" ${blocked}`);
      assert.match(fill, /^var\(--c-fill/);
      assert.match(text, /^var\(--c-muted/);
    }
    // Working, done, and Sign in while the session is read are not refusals.
    assertAccent(look('class="k-btn pri xl" disabled aria-disabled="true" aria-busy="true"'));
    assertAccent(look('class="k-btn pri xl is-ok" aria-disabled="true"'));
    assertAccent(look('class="k-btn pri sm" data-header-sign-in="" aria-disabled="true"'));
  });
}

// The boards write the pinks they need see-through as numbers, so a blue theme drew "2 to claim" in blue on pink.
test("a kit tint follows the palette its words use", () => {
  const kit = readFileSync(new URL("./kit.css", import.meta.url), "utf8");
  assert.deepEqual(kit.match(/rgba\((?:255,\s*76,\s*152|255,\s*128,\s*184),[^)]*\)/g), null);
  const tint = sheet("./kit.css").find((rule) => rule.selector.endsWith(".k-tag.live"));
  assert.match(tint?.body ?? "", /background:color-mix\(in srgb,var\(--picker-accent,#FF4C98\) 12%,transparent\)/);
});
