import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";

import { higher, rules, specificity } from "../../../test/fixtures/css-cascade.ts";

/**
 * `Sheet` and the kit's own dialog and phone sheet are one look. `Sheet` takes the glass, the title
 * and the numbers from the kit, and a screen that opens one draws no head of its own.
 */
const SRC = new URL("../../", import.meta.url).pathname;
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const sheet = rules(read("./Sheet.module.css"));
const kit = rules(read("./kit/kit.css"));

/** Every value of `property` that `selector` sets, wide screens first. */
function values(css: typeof kit, selector: string, property: string): string[] {
  return css.filter((rule) => rule.selector === selector)
    .flatMap((rule) => [...rule.body.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "g"))].map((match) => match[1]!.trim()));
}

test("a Sheet wears the kit's glass, corners and dimming", () => {
  assert.match(read("./Sheet.tsx"), /clsx\("k-glass-thick", styles\.sheet/);
  for (const property of ["background", "background-color", "box-shadow", "backdrop-filter"]) {
    assert.deepEqual(values(sheet, ".sheet", property), [], `the glass owns ${property}`);
  }
  assert.deepEqual(values(sheet, ".sheet", "border-radius"), [
    values(kit, "[data-blast-ui] .k-dialog", "border-radius")[0],
    values(kit, "[data-blast-ui] .k-sheet", "border-radius")[0],
  ]);
  // The page dims beside the sheet: a filter or fade around it would hide the page from its glass.
  assert.deepEqual(values(sheet, ".scrim", "backdrop-filter").concat(values(sheet, ".scrim", "background")), []);
  assert.equal(read("./Sheet.tsx").match(/<div className=\{clsx\("k-scrim", styles\.backdrop\)\}/g)?.length, 2, "on the server and live");
  const dimming = "[data-blast-ui] .scrim > .backdrop.backdrop";
  assert.deepEqual(["background", "opacity", "visibility"].map((property) => values(sheet, dimming, property)), [[], ["1"], ["visible"]]);
  assert.ok(higher(specificity(dimming), specificity('[data-blast-ui] .k-scrim[aria-hidden="true"]')) > 0, "it shows though Base UI marks it hidden");
});

test("a bar on the bottom edge is the sheet itself: its ground, its edge and its corners", () => {
  const withBar = "[data-blast-ui] .sheet:is(.hasCta, .hasDock)";
  assert.deepEqual(values(sheet, withBar, "background-color"), ["var(--card)"]);
  assert.ok(higher(specificity(withBar), specificity("[data-blast-ui] .k-glass-thick")) > 0, "over the glass's own fill");
  assert.deepEqual(values(sheet, ".cta, .dock", "border"), ["solid var(--sheet-edge)"]);
  for (const corner of ["border-end-start-radius", "border-end-end-radius"]) {
    assert.deepEqual(values(sheet, ".cta, .dock", corner), values(sheet, ".sheet", "border-radius"), corner);
  }
  for (const bar of [".cta", ".dock"]) assert.match(values(sheet, bar, "background")[0]!, /var\(--card\)/);
});

test("the shared head holds against the kit's title and what a screen draws under the close button", () => {
  const titles = sheet.map((rule) => rule.selector).filter((selector) => selector.endsWith(".title"));
  assert.equal(titles.length, 2, "wide screens and phones");
  for (const title of titles) assert.ok(higher(specificity(title), specificity("[data-blast-ui] .k-title")) > 0, title);
  assert.deepEqual(values(sheet, "[data-blast-ui] .sheet .close", "z-index"), ["1"]);
});

/** Heads that say more than a title: a coin beside its mark, and the big step title of a launch or a publish. */
const OWN_HEADS = [
  "components/social/coins/CoinSheet.tsx: <h2 id={props.titleId}>",
  "components/social/launch/LaunchReview.tsx: <h2 aria-live=\"polite\" className={clsx(cx(\"cr-launch-title\"), lcx(\"lc-deposit-title\"))} id=\"lc-sheet-title\" ref={titleRef} tabIndex={-1}>",
  "components/social/launch/LaunchReview.tsx: <h2 aria-live=\"polite\" className={cx(\"cr-launch-title\")} id=\"lc-sheet-title\" ref={titleRef} tabIndex={-1}>",
];

test("a screen that opens a Sheet uses its shared title", () => {
  const callers = globSync("**/*.tsx", { cwd: SRC, exclude: ["**/*.test.tsx", "**/*.example*.tsx"] })
    .map((path) => ({ path, source: readFileSync(`${SRC}${path}`, "utf8") }))
    .filter(({ path, source }) => path !== "components/blast-ui/Sheet.tsx" && /<Sheet\s/.test(source));
  assert.ok(callers.length > 15, "the scan reaches the sheets");
  // The heading with an id is the one that names the sheet; the others head a part of its content.
  const own = callers.flatMap(({ path, source }) => [...source.matchAll(/<h2 (?=[^\n]*\bid=)[^\n]*?[^=]>/g)]
    .filter(([tag]) => !tag.includes("k-title")).map(([tag]) => `${path}: ${tag}`));
  assert.deepEqual(own.sort(), OWN_HEADS);
});
