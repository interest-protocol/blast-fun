import assert from "node:assert/strict";
import test from "node:test";

import { unusedCss } from "./unused-css.mjs";

const card = "src/components/Card.module.css";
const unused = (css, code, extra = {}) => unusedCss(new Map(Object.entries({
  [card]: css,
  "src/components/Card.tsx": 'import styles from "./Card.module.css";\n' + code,
  ...extra,
})));

test("a class no component asks for is reported, wherever the rule sits", () => {
  const css = ".card { color: red } .old { color: red } @media (min-width: 1px) { .card .older:hover { color: red } }";
  assert.deepEqual(unused(css, "styles.card"), [card + " .old", card + " .older"]);
  assert.deepEqual(unused(css, 'clsx(styles.card, styles["old"], on && styles.older)'), []);
});

test("another sheet's class and a keyframe step are not this file's", () => {
  assert.deepEqual(unused(".card:global(.k-seg) > :global(:is(.k-thumb, [data-on])) { top: 0 } @keyframes in { 1.5% { top: 0 } }", "styles.card"), []);
});

test("a dot inside an attribute value is not a class", () => {
  assert.deepEqual(unused('.card input[data-f$=".bps"], .card [title="a].b"] { top: 0 }', "styles.card"), []);
});

test("a sheet read through a class mapper keeps the words its users say, not every class", () => {
  const css = ".row {} .row-done {} .is-open {} .old {}";
  const cx = 'import { scopedCx } from "./scoped-cx.ts";\nimport styles from "./Card.module.css";\nexport const cx = scopedCx(styles);\nexport const slots = { row: "row" };';
  const seen = (user) => unusedCss(new Map(Object.entries({ [card]: css, "src/components/cx.ts": cx, "src/components/User.tsx": `import { cx } from "./cx.ts";\n${user}` })));
  assert.deepEqual(seen('cx("row-done", open && "is-open"); // old'), [card + " .old"]);
  assert.deepEqual(seen("cx(`row-${state}`, `is-${on}`)"), [card + " .old"]);
  assert.deepEqual(seen('const label = "the old row"; const line = { rowClass: "row row-done is-open" };'), [card + " .old"]);
  assert.deepEqual(seen("import { cx } from './cx.ts';\ncx('row row-done is-open old');"), []);
  assert.deepEqual(seen('cx("row"); const label = `is-${on}`;'), [card + " .is-open", card + " .old", card + " .row-done"]);
});

test("a computed name or a module handed on may read any class", () => {
  for (const code of ["styles[tone]", "styles[`tone-${name}`]", "const { a } = styles", "<Row styles={styles} />", "export { styles }"]) assert.deepEqual(unused(".a {} .b {}", code), [], code);
});

test("a test, a comment or the same word elsewhere keeps no class", () => {
  assert.deepEqual(unused(".a {} .b {}", 'styles.a; // styles.b\n other.b; "b";', {
    "src/components/Card.test.tsx": 'import styles from "./Card.module.css"; styles.b;',
  }), [card + " .b"]);
});

test("composes keeps a class, here and in another sheet", () => {
  assert.deepEqual(unused('.a { composes: b; composes: c from "./Base.module.css" } .b {}', "styles.a", { "src/components/Base.module.css": ".c {} .d {}" }), ["src/components/Base.module.css .d"]);
});

test("a token is read by a rule, a query or a script, by name or by how the name starts", () => {
  const css = ".a { --one: 1; --two: 2; --tone-up: 3; --gone: var(--one); } @container style(--two: 2) { .a { top: 0 } }";
  assert.deepEqual(unused(css, "styles.a; const tone = `--tone-${side}`;"), [card + " --gone"]);
  assert.deepEqual(unused(".a { --gone: 1 }", 'styles.a; getPropertyValue("--gone");'), []);
  assert.deepEqual(unused(".a { --chart-up: 1 }", 'styles.a; css.getPropertyValue(token.replace("--", "--chart-"));'), []);
});

test("setting a token, or naming it in a comment, does not read it", () => {
  for (const code of ['el.style.setProperty("--gone", "1px");', 'const style = { "--gone": 1 };', "const style = { [`--gone`]: 1 };", "const css = `.b { --gone: ${size} }`;", "// --gone", "/** Reads `--gone`. */"]) {
    assert.deepEqual(unused(".a { --gone: 1 }", `styles.a;\n${code}`), [card + " --gone"], code);
  }
});
