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
});
