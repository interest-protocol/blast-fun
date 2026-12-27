import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

/*
 * Rules that make the browser restyle every element of the page on a press or when a window opens. On Home that is
 * 9,200 elements, over half a second on a slow phone.
 */
const SRC = new URL("../../", import.meta.url);
const rules: { file: string; rule: postcss.Rule }[] = [];
for (const file of globSync("**/*.css", { cwd: SRC })) {
  postcss.parse(readFileSync(new URL(file, SRC), "utf8")).walkRules((rule) => void rules.push({ file, rule }));
}

/** Splits on commas or spaces outside brackets. */
function split(text: string, at: RegExp): string[] {
  const parts = [""];
  let depth = 0;
  for (const char of text) {
    if ("([".includes(char)) depth++;
    else if (")]".includes(char)) depth--;
    if (!depth && at.test(char)) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** What a selector styles: its last part, once for each choice of an `:is()` in it. */
function subjects(selector: string): string[] {
  const last = split(selector.replace(/:global\(((?:[^()]|\([^()]*\))*)\)/g, "$1"), /[\s>+~]/).at(-1)!;
  const choice = /^(.*?):is\(((?:[^()]|\([^()]*\))*)\)(.*)$/.exec(last);
  return choice ? split(choice[2]!, /,/).flatMap((one) => subjects(choice[1] + one + choice[3])) : [last];
}

/** The browser finds these by class, attribute or a rare tag. Anything else means every element, or every span. */
const named = (subject: string) => /[.#[]/.test(subject.replace(/\((?:[^()]|\([^()]*\))*\)/g, "")) || /^(html|a|button|select|summary)\b/.test(subject);

test("a selector's subject is read through :is, :not and :global", () => {
  assert.deepEqual(subjects(':global(html[data-x]) .a :is(.b, span):not(i, b)'), [".b:not(i, b)", "span:not(i, b)"]);
  assert.deepEqual(["*", "span", ":focus-visible:not(input, .a)", "*::before", ".a", "[data-a]::after", "button:active"].map(named), [false, false, false, false, true, true, true]);
});

test("a rule on the way in (keys or touch) names what it styles", () => {
  const wide = rules.flatMap(({ file, rule }) => split(rule.selector, /,/).filter((selector) => selector.includes("data-blast-input"))
    .flatMap(subjects).filter((subject) => !named(subject)).map((subject) => `${file}: ${rule.selector} (${subject})`));
  assert.deepEqual(wide, []);
});

test("html takes no custom property from what is on the page, since each change of one restyles everything", () => {
  const set = rules.filter(({ rule }) => /(^|,)\s*(:global\()?html\)?:has\(/.test(rule.selector) && !rule.selector.includes("::"))
    .flatMap(({ file, rule }) => rule.nodes.filter((node) => node.type === "decl" && node.prop.startsWith("--")).map((node) => `${file}: ${rule.selector} ${node.toString()}`));
  assert.deepEqual(set, []);
});

test("the toasts' place reaches the toasts and nobody else", () => {
  const css = readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8");
  for (const name of ["--dock-clear", "--toast-foot"]) assert.match(css, new RegExp(`@property ${name} \\{[^}]*inherits: false`));
  assert.match(css, /body > \[data-blast-ui\], \[data-blast-ui\] > section\[aria-label="Notifications"\] \{ --dock-clear: inherit; --toast-foot: inherit; \}/);
});

test("nothing styles all that lies behind a window, and its marked loops stand still", () => {
  assert.deepEqual(rules.filter(({ rule }) => /\[data-modal-background\][^,{]*\*/.test(rule.selector)).map(({ file }) => file), []);
  const held = rules.filter(({ rule }) => rule.selector === "[data-modal-paused]").map(({ rule }) => rule.toString()).join();
  assert.match(held, /&, &::before, &::after \{ animation-play-state: paused !important; \}/);
});
