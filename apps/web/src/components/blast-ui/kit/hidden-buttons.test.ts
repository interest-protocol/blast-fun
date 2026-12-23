import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { higher, rules, specificity, split } from "../../../../test/fixtures/css-cascade.ts";

const SRC = fileURLToPath(new URL("../../../", import.meta.url));
const KIT = specificity("[data-blast-ui] .k-ib");
/** A shared button and the class a page hands it, with no other element between the two. */
const BUTTON = /<(?:Icon|Kit|Action|Disclosure)Button(?:Link)?\b(?:(?!<[A-Za-z/])[\s\S])*?className=\{([^}]*)\}/g;

function sheetOf(file: string, source: string): string | null {
  const path = /import styles from "([^"]+\.module\.css)"/.exec(source)?.[1];
  if (!path) return null;
  return path.startsWith("#web/") ? join(SRC, path.slice(5)) : join(dirname(file), path);
}

/** The classes this file puts on shared buttons. */
function buttonClasses(source: string): string[] {
  return [...source.matchAll(BUTTON)].flatMap(([, given]) => [...given!.matchAll(/styles\.(\w+)/g)].map((found) => found[1]!));
}

/** Every selector of a sheet that hides what it names. */
function hidingSelectors(sheet: string): string[] {
  return rules(readFileSync(sheet, "utf8"))
    .filter((rule) => /(?:^|[;\s])display:\s*none/.test(rule.body))
    .flatMap((rule) => split(rule.selector));
}

/** The classes a selector asks of the element it lands on. */
function subjectClasses(selector: string): string[] {
  const subject = selector.split(/[\s>+~]+(?![^(]*\))/).at(-1)!;
  return [...subject.matchAll(/\.([\w-]+)/g)].map((found) => found[1]!);
}

/**
 * On 2026-12-23 every phone drew the trader's picture on top of the name and the amount in a coin's
 * trades: the page hid it with a rule that weighs the same as the kit's own `display`, and the kit
 * comes later. A tie is a loss here, because the order of two sheets is not ours to choose.
 */
test("a page that hides a shared button outweighs the kit, so the button really goes", () => {
  const stillShown = new Set<string>();
  for (const name of globSync("**/*.tsx", { cwd: SRC })) {
    const file = join(SRC, name);
    const source = readFileSync(file, "utf8");
    const classes = buttonClasses(source);
    const sheet = classes.length > 0 ? sheetOf(file, source) : null;
    if (!sheet) continue;
    for (const selector of hidingSelectors(sheet)) {
      const hidesButton = subjectClasses(selector).some((given) => classes.includes(given));
      if (hidesButton && higher(specificity(selector), KIT) <= 0) stillShown.add(`${sheet.slice(SRC.length)}: ${selector}`);
    }
  }
  assert.deepEqual([...stillShown], []);
});
