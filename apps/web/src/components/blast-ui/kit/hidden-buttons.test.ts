import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { higher, rules, specificity, split, type Specificity } from "../../../../test/fixtures/css-cascade.ts";

const SRC = fileURLToPath(new URL("../../../", import.meta.url));
/** How much the kit's own `display` weighs: more for a full-width button. */
const KIT = specificity("[data-blast-ui] .k-ib");
const KIT_BLOCK = specificity("[data-blast-ui] .k-btn.block");
/** A shared button's whole opening tag and the class a page hands it, with no other element in between. */
const BUTTON = /<(?:Icon|Kit|Action|Disclosure)Button(?:Link)?\b(?:(?!<[A-Za-z/])[\s\S])*?className=\{([^}]*)\}(?:(?!<[A-Za-z/])[\s\S])*?(?<!=)>/g;

function sheetOf(file: string, source: string): string | null {
  const path = /import styles from "([^"]+\.module\.css)"/.exec(source)?.[1];
  if (!path) return null;
  return path.startsWith("#web/") ? join(SRC, path.slice(5)) : join(dirname(file), path);
}

/** The classes this file puts on shared buttons, each with the weight a rule must beat to hide that button. */
function buttonClasses(source: string): Map<string, Specificity> {
  const weights = new Map<string, Specificity>();
  for (const [tag, given] of source.matchAll(BUTTON)) {
    const block = /\sblock[\s=/>]/.test(tag);
    for (const [, name] of given!.matchAll(/styles\.(\w+)/g)) {
      if (block || !weights.has(name!)) weights.set(name!, block ? KIT_BLOCK : KIT);
    }
  }
  return weights;
}

/** Every selector of a sheet that hides what it names. */
function hidingSelectors(sheet: string): string[] {
  return rules(readFileSync(sheet, "utf8"))
    .filter((rule) => /(?:^|[;\s])display:\s*none(?!\s*!important)/.test(rule.body))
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
    const sheet = classes.size > 0 ? sheetOf(file, source) : null;
    if (!sheet) continue;
    for (const selector of hidingSelectors(sheet)) {
      const kit = subjectClasses(selector).map((given) => classes.get(given)).find(Boolean);
      if (kit && higher(specificity(selector), kit) <= 0) stillShown.add(`${sheet.slice(SRC.length)}: ${selector}`);
    }
  }
  assert.deepEqual([...stillShown], []);
});
