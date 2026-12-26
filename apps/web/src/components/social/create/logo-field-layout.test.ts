import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

const read = (path: string) => postcss.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const create = read("./create.module.css");

/** What a phone gets for one part of the logo field, from the shared styles. */
function onPhones(part: RegExp): Record<string, string> {
  const found: Record<string, string> = {};
  create.walkAtRules("media", (media) => {
    if (media.params !== "(max-width: 760px)") return;
    media.walkRules(part, (rule) => rule.walkDecls(({ prop, value }) => { found[prop] = value; }));
  });
  return found;
}

/** On 2026-12-23 the note stood in an 88px column under the logo on Create presale and broke over five lines. */
test("on phones the logo's size note stands beside the logo, at the full width left", () => {
  assert.equal(onPhones(/\.cr-ident$/)["flex-direction"], "column");
  const field = onPhones(/\.cr-ident > \.cr-logo-col$/);
  assert.equal(field["display"], "grid");
  assert.equal(field["grid-template-columns"], "5rem minmax(0, 1fr)");
  // The logo spans every row of the first column, so the words cannot fall under it.
  assert.equal(onPhones(/\.cr-ident > \.cr-logo-col > \.cr-logo$/)["grid-row"], "1 / 4");
  assert.equal(onPhones(/\.cr-logo-note$/)["max-width"], "none");
});

test("the launch form keeps no logo layout of its own", () => {
  const own: string[] = [];
  read("../launch/launch.module.css").walkRules(/\.cr-(ident|logo-(col|title|note))/, (rule) => { own.push(rule.selector); });
  assert.deepEqual(own, []);
});
