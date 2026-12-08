import assert from "node:assert/strict";
import test from "node:test";

import { homeSheets, higher, rules, specificity, split, type Rule } from "../../../test/fixtures/css-cascade.ts";
import { DOCK_FIT_STEPS } from "./blocks/home/desktop/dock-fit.ts";

/**
 * The floors and stops that hold a row together are the ones that actually win.
 *
 * A rule written to override another only works if it outranks it, and a rule that loses reads
 * exactly like a rule that works: same declaration, same diff, no warning anywhere. This has gone
 * wrong five times in one audit — a press that cancelled a scale it never reached, a reduced-motion
 * stop that left a flame looping, a ticker floor on `.lr-tk` beaten by the ported `.lr-l1>.lr-tk`,
 * the same floor written above the `min-width:0` it answers, and a chart's shrink on `.lr-spark`
 * beaten by `.k-spark` further down the sheet at equal weight.
 *
 * The rows these hold up are flex boxes whose ported rules clear `min-width` on one item per line,
 * so that item becomes the only one able to give and gives everything: a 320px screen drew a row
 * with a HOT pill, a tick and a price above a coin nobody could name, and a price rendered at zero
 * beside an age of "1,284h". `kit.css` is generated from the board, so a regression arrives through
 * `port-kit.py`, where nothing else would catch it.
 *
 * So each entry below names an element by its classes, a property, and the rule that has to win
 * for the layout to hold. The check weighs every rule that could set that property on that element
 * the way a browser does and reports the winner, so demoting or moving one of these fails here
 * rather than in somebody's eye three widths later.
 */

type Case = Readonly<{
  /** What the element is, in words. */
  what: string;
  /** The classes on the element the declaration lands on. */
  classes: readonly string[];
  /** The declaration's property. */
  property: string;
  /** Every class true of what comes before it; a rule asking for any other is about another element. */
  within: readonly string[];
  /** The selector that has to win it, as written in the sheet. */
  wins: string;
  /** The value it has to win with: two rules can share a selector and differ only in order. */
  value: string;
  /** The viewport the question is asked at: the sheets are split at 760/761px. */
  at: number;
}>;

const CASES: readonly Case[] = [
  {
    what: "the rich row's ticker on line one, above a HOT pill, a tick and a price",
    classes: ["lr-tk"],
    within: ["lr-l1", "k-row-main", "k-row"],
    property: "min-width",
    wins: ".lr-l1>.lr-tk",
    value: "2rem",
    at: 320,
  },
  {
    what: "the rich row's price on line two, beside an age holding its own width",
    classes: ["num"],
    within: ["lr-l2", "k-row-sub", "k-row-main", "k-row"],
    property: "min-width",
    wins: ".lr-l2>.num:first-child",
    value: "2.75rem",
    at: 320,
  },
  {
    what: "the phone graduated row's ticker, which holds its letters against the price",
    classes: ["lr-tk"],
    within: ["k-row-sub", "k-row", "k-row-main"],
    property: "min-width",
    wins: ".k-row-sub>.lr-tk",
    value: "2.75rem",
    at: 390,
  },
  {
    what: "the desktop graduated row's chart, which yields its width before the text does",
    classes: ["k-spark", "lr-spark"],
    within: ["k-row"],
    property: "flex",
    wins: ".k-spark.lr-spark",
    value: "0 20 64px",
    at: 1280,
  },
  {
    what: "the desktop graduated row's name column, which grows into what the chart gives up",
    classes: ["k-row-main"],
    within: ["k-row"],
    property: "flex",
    wins: ".k-row:has(>.k-spark)>.k-row-main",
    value: "1 1 auto",
    at: 1280,
  },
  ...[1219, 1220].flatMap((at) => [
    { what: "the exact total in the Home dock", classes: ["dockExact"], within: ["pf-v"], property: "display", wins: ".dockExact", value: at > 1219 ? "inline" : "none", at },
    { what: "the compact total in the Home dock", classes: ["dockCompact"], within: ["pf-v"], property: "display", wins: ".dockCompact", value: at > 1219 ? "none" : "inline", at },
  ]),
  // The last two are the dock's fit ladder, asked with its attribute taken as set: that is the
  // state being weighed, and the attribute sits on an ancestor like any class above.
  {
    what: "Deposit, Withdraw and Bridge, dropped from a dock whose row has run out of room",
    classes: ["pf-io"],
    within: ["k-dock", "pf-l"],
    property: "display",
    wins: '.k-dock[data-fit~="move"] .pf-io',
    value: "none",
    at: 1024,
  },
  {
    what: "the dock's sound and hotkeys group, dropped before the money is touched",
    classes: ["bb-tools"],
    within: ["k-dock", "bb-right"],
    property: "display",
    wins: '.k-dock[data-fit~="sound"] .bb-tools',
    value: "none",
    at: 1024,
  },
  // The desktop Buy beside a Sell, and the same Buy alone (#362): the pair's flat face is meant to
  // beat the kit's press scale and the kit's own height, whether the dock holds a Sell or not.
  {
    what: "a desktop card's ⚡ in its pair, pressed: it stays put instead of taking the kit's scale",
    classes: ["k-qbuy", "ct-bolt"],
    within: ["pair", "gc-qb"],
    property: "transform",
    wins: ":is(.dock > :global(.k-qbo), .pair) >",
    value: "none",
    at: 1280,
  },
  {
    what: "a desktop row's lone ⚡ in its dock, at the pair's shared height",
    classes: ["k-qbuy", "ct-bolt"],
    within: ["dock", "k-qbo", "k-qb"],
    property: "height",
    wins: ":is(.dock > :global(.k-qbo), .pair) > :is(:global(.k-qbuy.ct-bolt), :global(.k-btn))",
    value: "var(--quick-trade-height, 2rem)",
    at: 1280,
  },
  {
    what: "the Sell beside it, at the same height rather than its own size's",
    classes: ["k-btn", "xs"],
    within: ["pair", "gc-qb"],
    property: "height",
    wins: ":is(.dock > :global(.k-qbo), .pair) > :is(:global(.k-qbuy.ct-bolt), :global(.k-btn))",
    value: "var(--quick-trade-height, 2rem)",
    at: 1280,
  },
];

/**
 * One selector per alternative, so a module's `:is(.a > .b, .c) > .d` is read as the two selectors
 * it stands for, and `:global(.x)` as `.x`. Specificity is still weighed on the selector as written.
 */
function alternatives(selector: string): string[] {
  const unwrapped = selector.replace(/:global\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, "$1");
  const open = unwrapped.indexOf(":is(");
  if (open < 0) return [unwrapped];
  let depth = 0;
  let end = open + 3;
  for (; end < unwrapped.length; end += 1) {
    if (unwrapped[end] === "(") depth += 1;
    else if (unwrapped[end] === ")" && --depth === 0) break;
  }
  return split(unwrapped.slice(open + 4, end)).flatMap((choice) =>
    alternatives(unwrapped.slice(0, open) + choice + unwrapped.slice(end + 1)));
}

/** Evaluate each width condition independently, including complementary media queries. */
function applies(media: string, at: number): boolean {
  if (!media.startsWith("@media")) return false;
  const matchesWidth = [...media.matchAll(/\((min|max)-width:\s*(\d+)px\)/g)].every(([, kind, px]) =>
    kind === "min" ? at >= Number(px) : at <= Number(px));
  return media.startsWith("@media not all and ") ? !matchesWidth : matchesWidth;
}

/**
 * A selector without its pseudo-class arguments: `:has(>.k-sep)` is about a child, not about the
 * element the declaration lands on, so it has no place in either reading below.
 */
function strip(selector: string): string {
  let bare = selector;
  for (let open = bare.search(/:[\w-]+\(/); open >= 0; open = bare.search(/:[\w-]+\(/)) {
    let depth = 0;
    let end = bare.indexOf("(", open);
    for (; end < bare.length; end += 1) {
      if (bare[end] === "(") depth += 1;
      else if (bare[end] === ")" && --depth === 0) break;
    }
    bare = bare.slice(0, open) + bare.slice(end + 1);
  }
  return bare;
}

/** The classes a selector asks of its subject: the element the declaration lands on. */
function subjectClasses(selector: string): string[] {
  const bare = strip(selector);
  const parts = bare.split(/[\s>+~]+/).filter(Boolean);
  const subject = parts[parts.length - 1] ?? bare;
  return [...subject.matchAll(/\.([\w-]+)/g)].map((found) => found[1]!);
}

/** The classes a selector asks of the subject's ancestors. */
function ancestorClasses(selector: string): string[] {
  const bare = strip(selector);
  const parts = bare.split(/[\s>+~]+/).filter(Boolean);
  return parts.slice(0, -1).flatMap((part) => [...part.matchAll(/\.([\w-]+)/g)].map((found) => found[1]!));
}

/** What a body sets a property to, or undefined when it does not set it. */
function declared(body: string, property: string): string | undefined {
  const found = new RegExp(`(?:^|;)\\s*${property}\\s*:([^;]*)`).exec(body);
  return found?.[1]?.trim();
}

/** Does a selector ask only for what this element is, and only for ancestors it really sits under? */
function about(selector: string, probe: Case): boolean {
  // The ancestor half of a selector is taken as satisfied: these elements really do sit where the
  // rules expect them. What is being weighed is the contest on the element.
  const subject = subjectClasses(selector);
  if (subject.length === 0 || !subject.every((name) => probe.classes.includes(name))) return false;
  // A rule hung on anything else is about another element that happens to share a class:
  // `.lr-l1>.lr-tk` is the rich row's ticker on line one, not the graduated row's on the line
  // below, and `.lr-l2>.num:first-child~.num` is the age standing after the price, not the price.
  // So every class a rule asks of what comes before has to be one this element really sits under
  // or after.
  return ancestorClasses(selector).every((name) => probe.within.includes(name));
}

/** Every rule that could set this element's property at this width, each on its own selector. */
function candidatesFor(probe: Case): Rule[] {
  const candidates: Rule[] = [];
  for (const sheet of homeSheets()) {
    for (const rule of sheet.rules) {
      if (!rule.conditions.every((condition) => applies(condition, probe.at)) || declared(rule.body, probe.property) === undefined) continue;
      for (const selector of split(rule.selector)) {
        if (alternatives(selector).some((choice) => about(choice, probe))) candidates.push({ ...rule, selector });
      }
    }
  }
  return candidates;
}

test("every load-bearing rule outranks the rules it answers", () => {
  for (const probe of CASES) {
    const candidates = candidatesFor(probe);
    assert.ok(candidates.length > 0, `${probe.what}: no rule sets ${probe.property} at ${probe.at}px`);
    const top = candidates.reduce((best, rule) =>
      higher(specificity(rule.selector), specificity(best.selector)) >= 0 ? rule : best);
    const won = declared(top.body, probe.property);
    assert.ok(
      top.selector.includes(probe.wins) && won === probe.value,
      `${probe.what}: ${probe.property} comes out \`${won}\` from \`${top.selector}\`, not \`${probe.value}\`` +
      ` from \`${probe.wins}\`. Candidates: ${candidates.map((rule) => `${rule.selector} {${probe.property}:${declared(rule.body, probe.property)}}`).join(", ")}`,
    );
  }
});

/**
 * The dock hides its own controls, so the ladder lives in two places: the step names in
 * `dock-fit.ts`, which the dock writes into `data-fit`, and the rules in the sheet that read them.
 * A step renamed or dropped on one side leaves the other silently doing nothing — the dock would
 * keep setting `links` while the sheet waited for `social`, and the row would spill as it did
 * before any of this. So the names and their order have to match, and the order matters: it is
 * what the dock gives up first.
 */
test("the dock's fit ladder is the one the dock sets", () => {
  const steps: string[] = [];
  for (const sheet of homeSheets()) {
    for (const rule of sheet.rules) {
      if (!/(?:^|;)\s*display\s*:\s*none\s*(?:;|$)/.test(rule.body)) continue;
      for (const [, step] of rule.selector.matchAll(/\[data-fit~="([^"]+)"\]/g)) {
        if (!steps.includes(step!)) steps.push(step!);
      }
    }
  }
  assert.deepEqual(steps, [...DOCK_FIT_STEPS],
    `the sheet's fit steps are ${JSON.stringify(steps)}, the dock sets ${JSON.stringify(DOCK_FIT_STEPS)}`);
});

/** The declarations a rule makes, custom properties aside: those cascade on their own terms. */
function declaredProps(body: string): string[] {
  return body
    .split(";")
    .map((part) => part.split(":")[0]?.trim() ?? "")
    .filter((name) => name.length > 0 && !name.startsWith("--"));
}

/**
 * A stop written for a reader who asked for less motion, less transparency or more contrast is the
 * easiest rule in the sheet to lose. A media query adds no weight, so a plain rule further down the
 * file beats it with nothing to show for it: no warning, no failing pixel, and a diff that reads
 * exactly like one that works. The reader simply keeps the animation they asked not to have.
 *
 * This found two in blast-mode's panels: the workspace tab's `transition:none` sat twenty lines
 * above the transform transition it answered, so the tab went on animating, and the dock chip's
 * said nothing a later rule did not already say. The dock's own transparency fallback was written
 * the same way an hour before this was added, which is how often it happens.
 *
 * So: a preference rule has to be able to win. One is counted as answered when a later preference
 * rule with the same query covers the same selector and property, which is how a sheet that states
 * a stop twice stays honest.
 */
const PREFERENCE = /prefers-(reduced-motion|reduced-transparency|contrast)|pointer:\s*coarse/;

/** The rules after `at` that could take this declaration away from the one that made it. */
function rivalsBelow(rules: readonly Rule[], at: number, selector: string, property: string): Rule[] {
  return rules.slice(at + 1).filter((other) =>
    split(other.selector).includes(selector) &&
    declaredProps(other.body).includes(property) &&
    higher(specificity(other.selector), specificity(selector)) >= 0);
}

/** Every declaration in one sheet that a reader's preference asks for and does not get. */
function lostFallbacks(sheet: Readonly<{ name: string; rules: readonly Rule[] }>): string[] {
  const lost: string[] = [];
  for (const [at, rule] of sheet.rules.entries()) {
    if (!rule.conditions.some((condition) => PREFERENCE.test(condition))) continue;
    for (const selector of split(rule.selector)) {
      for (const property of declaredProps(rule.body)) {
        const rivals = rivalsBelow(sheet.rules, at, selector, property);
        const covering = rivals.filter((other) => other.conditions.every((condition) => rule.conditions.includes(condition)));
        const beaten = covering.some((other) => !other.conditions.some((condition) => PREFERENCE.test(condition)));
        const restated = covering.some((other) => other.conditions.some((condition) => PREFERENCE.test(condition)));
        if (beaten && !restated) lost.push(`${sheet.name}: \`${selector} { ${property} }\` under \`${rule.media}\` is overruled further down the file`);
      }
    }
  }
  return lost;
}

test("nested viewport and color queries keep the outer accessibility preference", () => {
  const nested = rules(`
    @media (max-width: 700px) {
      @media (prefers-reduced-motion: reduce) {
        @media (prefers-color-scheme: dark) { .panel { transition: none } }
      }
      .panel { transition: opacity 1s }
    }
  `);
  assert.deepEqual(nested[0]?.conditions, [
    "@media (max-width: 700px)",
    "@media (prefers-reduced-motion: reduce)",
    "@media (prefers-color-scheme: dark)",
  ]);
  assert.equal(lostFallbacks({ name: "nested fixture", rules: nested }).length, 1);
});

test("every Home preference fallback can still win", () => {
  const lost = homeSheets().flatMap(lostFallbacks);
  assert.deepEqual(lost, [], `a reader's preference is being ignored:\n${lost.join("\n")}`);
});
