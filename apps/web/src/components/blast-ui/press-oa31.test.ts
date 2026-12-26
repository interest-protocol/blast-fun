import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * OA-31: a claim that is running or has landed stays focusable and says so with `aria-disabled="true"`, so its button
 * must not answer a press, reduced motion's dip included.
 */
const css = readFileSync(new URL("./kit/kit.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

test('OA-31: the shared buttons press only when enabled: neither `disabled` nor `aria-disabled="true"` answers', () => {
  const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) =>
    selectors!.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), body: body! })));
  for (const [control, opacity] of [[".k-btn", "1"], [".k-ib", ".5"]]) {
    const off = `[data-blast-ui] ${control}:is(:disabled,[aria-disabled="true"]):active`;
    assert.ok(rules.some((rule) => rule.selector === off && rule.body === "transform:none"), `${control} still shrinks while off`);
    // Reduced motion dims a press instead of shrinking it; a control that is off keeps the opacity it rests at.
    assert.ok(rules.some((rule) => rule.selector === off && rule.body === `opacity:${opacity}`), `${control} still dims while off`);
  }
});
