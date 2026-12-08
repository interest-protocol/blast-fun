import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { rules } from "../../../../test/fixtures/css-cascade.ts";

/**
 * Two fingerprints of a stray brace in a design board.
 *
 * `port-kit.py` splits the boards on brace depth, so one unbalanced `}` reparents everything below
 * it. The rules after it are read as living inside a block they do not belong to and come out
 * without their `[data-blast-ui]` prefix — loose on the whole document — while the steps inside a
 * later `@keyframes` are read as top-level rules and get the prefix instead, which is not valid
 * CSS. A single stray brace did both to 89 rules at once, and nothing caught it: the page still
 * rendered, the typecheck passed, and `port-kit.py --check` passed too, because check only
 * regenerates and compares — it compared the same wrong output against itself.
 *
 * These assert the shape of the generated file rather than any one rule, because the damage never
 * appears where the mistake was made.
 */
const CSS = readFileSync(new URL("./kit.css", import.meta.url), "utf8");
const ROOT = "[data-blast-ui]";

/** Every selector the sheet declares, with at-rule preludes and keyframe steps left out. */
function selectors(): readonly string[] {
  const text = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  for (const [, selector] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const one = selector.trim().replace(/\s+/g, " ");
    if (one && !one.startsWith("@")) found.push(one);
  }
  return found;
}

/** A keyframe step — `from`, `to`, `60%`, `0%,80%` — which must never carry the scope. */
const STEP = /^(from|to|-?[\d.]+%)(\s*,\s*(from|to|-?[\d.]+%))*$/;

test("every rule in kit.css is scoped, and no keyframe step is", () => {
  const all = selectors();
  assert.ok(all.length > 1000, `only ${all.length} rules parsed out of kit.css; the file looks truncated`);

  const loose = all.filter((one) => !one.startsWith(ROOT) && !STEP.test(one) && !one.startsWith(":where("));
  assert.deepEqual(
    loose.slice(0, 8),
    [],
    `${loose.length} rule(s) in kit.css are not scoped under ${ROOT} and would style the whole page. ` +
      `This is what a stray brace in a board looks like — check the braces around the most recent board edit.`,
  );

  const scopedSteps = all.filter((one) => one.startsWith(ROOT) && STEP.test(one.slice(ROOT.length).trim()));
  assert.deepEqual(
    scopedSteps.slice(0, 8),
    [],
    `${scopedSteps.length} keyframe step(s) were scoped under ${ROOT}, which is not valid CSS. ` +
      `A @keyframes block was read as top-level rules, so a brace above it is unbalanced.`,
  );
});


test("Home skeletons wait 300ms before revealing at both breakpoint tiers", () => {
  const reveal = rules(CSS).filter((rule) => rule.selector === `${ROOT} .k-sk-visual`);
  assert.deepEqual(reveal.map(({ media }) => media).sort(), ["@media (max-width:760px)", "@media not all and (max-width:760px)"]);
  for (const { body } of reveal) {
    assert.match(body, /animation:k-sk-reveal 0s var\(--loading-delay,300ms\) both/);
  }
  assert.equal((CSS.match(/@keyframes k-sk-reveal\{from\{visibility:hidden\}to\{visibility:visible\}\}/g) ?? []).length, 2);
});
