import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** The `.form` width cap a window of this width gets: the last rule that applies wins, as both weigh the same. */
function capAt(width: number): string | undefined {
  let cap: string | undefined;
  postcss.parse(read("./purchase-form.module.css")).walkRules(".form", (rule) => {
    const query = rule.parent?.type === "atrule" ? (rule.parent as postcss.AtRule).params : "";
    const limit = /^\(max-width: (\d+)px\)$/.exec(query)?.[1];
    assert.ok(query === "" || limit, `this test cannot read "${query}"`);
    if (limit === undefined || width <= Number(limit)) rule.walkDecls("max-inline-size", ({ value }) => { cap = value; });
  });
  return cap;
}

/** On 2026-12-22 a 606px window's sheet was wider than the form's cap: 16px of margin on the left, 43px on the right. */
test("the boost and name forms fill the phone sheet at every width it opens at, and keep their cap in the dialog", () => {
  const phone = Number(/const PHONE = "\(max-width: (\d+)px\)"/.exec(read("../../kit/KitSheet.tsx"))?.[1]);
  assert.deepEqual([390, 606, phone].map(capAt), ["none", "none", "none"]);
  assert.deepEqual([phone + 1, 1440].map(capAt), ["29.5rem", "29.5rem"]);
  for (const form of ["./BoostForm.tsx", "./CoinNameForm.tsx"]) {
    assert.match(read(form), /from "\.\/purchase-form\.module\.css"[\s\S]*<(?:section|form) [^>]*className=\{styles\.form\}/, form);
  }
});
