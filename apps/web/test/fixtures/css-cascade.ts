import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Reading the Blast UI stylesheets the way a browser would.
 *
 * Several guards need to know not what a stylesheet says but which declaration actually applies,
 * because a rule that loses the cascade is indistinguishable from a working one in a diff. That has
 * gone wrong repeatedly in one direction: a floor, a stop or a fallback written on a shorter
 * selector than the rule it means to override, which then silently does nothing — a press that
 * cancelled a scale it never reached, a reduced-motion stop that left a flame looping, a min-width
 * floor on `.lr-tk` beaten by the ported `.lr-l1>.lr-tk`.
 *
 * So these parse the sheets, expand `:is()`, drop `:not()`, weigh selectors as CSS weighs them, and
 * hand back the winner. Test-only: nothing here ships.
 */

const COMPONENTS = fileURLToPath(new URL("../../src/components/", import.meta.url));
const ROOTS = ["blast-ui", "social", "presale-pages", "sign-in"].map((dir) => join(COMPONENTS, dir));

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

export type Rule = Readonly<{ media: string; conditions: readonly string[]; selector: string; body: string }>;

function blockEnd(text: string, open: number): number {
  let depth = 1;
  let close = open + 1;
  while (depth > 0) {
    if (text[close] === "{") depth += 1;
    else if (text[close] === "}") depth -= 1;
    close += 1;
  }
  return close;
}

/** Extract style rules with their full outer-to-inner conditional context. */
export function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let index = 0;
  const block = (conditions: readonly string[], end: number) => {
    while (index < end) {
      const open = text.indexOf("{", index);
      if (open < 0 || open >= end) return;
      const head = text.slice(index, open).trim();
      if (head.startsWith("@")) {
        const close = blockEnd(text, open);
        // Conditional groups hold rules; `@keyframes` holds frames, which are not rules.
        if (!head.startsWith("@keyframes")) {
          index = open + 1;
          block([...conditions, head], close - 1);
        }
        index = close;
        continue;
      }
      const close = text.indexOf("}", open);
      out.push({ media: conditions.join(" and "), conditions, selector: head.replace(/\s+/g, " "), body: text.slice(open + 1, close) });
      index = close + 1;
    }
  };
  block([], text.length);
  return out;
}

/** Splits a selector list at its top-level commas. */
export function split(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === "(") depth += 1;
    else if (list[i] === ")") depth -= 1;
    else if (list[i] === "," && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts;
}

/** One selector as a comparable key: `:is(a, b)` expanded, every `:not(…)` dropped. */
export function keys(selector: string): string[] {
  const is = selector.indexOf(":is(");
  if (is >= 0) {
    const [inner, end] = argument(selector, is);
    return split(inner).flatMap((option) => keys(`${selector.slice(0, is)}${option}${selector.slice(end + 1)}`));
  }
  let out = selector;
  for (let not = out.indexOf(":not("); not >= 0; not = out.indexOf(":not(")) {
    const [, end] = argument(out, not);
    out = out.slice(0, not) + out.slice(end + 1);
  }
  return [out.replace(/\s+/g, " ").trim()];
}

/** The argument of the pseudo-class opening at `at` (`:is(`, `:not(`, …) and the index of its closing paren. */
function argument(selector: string, at: number): [string, number] {
  let depth = 0;
  let end = selector.indexOf("(", at);
  const open = end;
  for (; end < selector.length; end += 1) {
    if (selector[end] === "(") depth += 1;
    else if (selector[end] === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  return [selector.slice(open + 1, end), end];
}

export type Specificity = readonly [number, number, number];
export const higher = (a: Specificity, b: Specificity) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** A selector's specificity: `:global()` is transparent, `:where()` weighs nothing, `:is()`/`:not()`/`:has()` their heaviest argument. */
export function specificity(selector: string): Specificity {
  const total = [0, 0, 0];
  let rest = selector;
  for (let at = rest.search(/:(global|where|is|not|has)\(/); at >= 0; at = rest.search(/:(global|where|is|not|has)\(/)) {
    const name = /:(global|where|is|not|has)\(/.exec(rest.slice(at))![1];
    const [inner, end] = argument(rest, at);
    if (name === "global") {
      rest = rest.slice(0, at) + " " + inner + " " + rest.slice(end + 1);
      continue;
    }
    if (name !== "where") {
      const heaviest = split(inner).map(specificity).sort((a, b) => higher(b, a))[0]!;
      total[0] += heaviest[0];
      total[1] += heaviest[1];
      total[2] += heaviest[2];
    }
    rest = rest.slice(0, at) + rest.slice(end + 1);
  }
  rest = rest.replace(/\[[^\]]*\]/g, () => {
    total[1] += 1;
    return " ";
  });
  total[0] += (rest.match(/#[\w-]+/g) ?? []).length;
  total[1] += (rest.match(/\.[\w-]+/g) ?? []).length + (rest.match(/(?<!:):[\w-]+/g) ?? []).length;
  total[2] += (rest.match(/::[\w-]+/g) ?? []).length + (rest.match(/(?:^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
  return total as unknown as Specificity;
}

/** Every stylesheet under the component roots, with its rules, in the order a browser reads them. */
export function blastSheets(): readonly Sheet[] {
  return ROOTS.flatMap(cssFiles).map((path) => ({ path, name: relative(COMPONENTS, path), rules: rules(readFileSync(path, "utf8")) }));
}

/** Home screens and the shared Blast UI used to assemble them. */
export function homeSheets(): readonly Sheet[] {
  return blastSheets().filter(({ name }) =>
    name.startsWith("blast-ui/kit/") || name.startsWith("blast-ui/blocks/home/") || name.startsWith("social/app-home/"));
}

export type Sheet = Readonly<{ path: string; name: string; rules: readonly Rule[] }>;

/** The declaration the cascade picks from candidates read in order: heaviest, latest on a tie. */
export function winner<T extends Readonly<{ selector: string }>>(candidates: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const candidate of candidates) {
    if (!best || higher(specificity(candidate.selector), specificity(best.selector)) >= 0) best = candidate;
  }
  return best;
}
