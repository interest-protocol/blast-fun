import assert from "node:assert/strict";
import test from "node:test";

import { blastSheets } from "../../../test/fixtures/css-cascade.ts";

const sheets = blastSheets();
const ALONE = /--back-alone:\s*1/;

test("where the way back is the arrow alone, the focus ring goes round the arrow, not round the empty touch area beside it", () => {
  const own = sheets.find(({ name }) => name === "blast-ui/PageBack.module.css")!.rules;
  const bodyOf = (selector: string) => own.filter((rule) => rule.selector === selector).map(({ body }) => body).join();
  assert.match(bodyOf(".back:focus-visible"), /outline: calc\(\.125rem \* \(1 - var\(--back-alone, 0\)\)\) solid/, "the button's own ring goes");
  assert.match(bodyOf(".back:focus-visible svg"), /outline: calc\(\.125rem \* var\(--back-alone, 0\)\) solid/, "the arrow's comes");
  assert.match(bodyOf(".arrow"), ALONE, "a button without a name");

  // A narrow place hides the name: the rule beside it, under the same condition, says the arrow is alone.
  const hidden = sheets.flatMap(({ name, rules }) => rules
    .filter(({ selector, body }) => selector.endsWith(".back span") && /display:\s*none/.test(body))
    .map(({ media, selector }) => ({ place: `${name} ${media}`, said: rules.some((rule) => rule.media === media && `${rule.selector} span` === selector && ALONE.test(rule.body)) })));
  assert.equal(hidden.length, 3, "two headers and the wallets' trail");
  assert.deepEqual(hidden.filter(({ said }) => !said), []);
});
