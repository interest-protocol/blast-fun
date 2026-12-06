import assert from "node:assert/strict";
import test from "node:test";

import { homeSheets, higher, keys, specificity, split } from "../../../test/fixtures/css-cascade.ts";

/**
 * A reader who asked for less motion gets none of the decorative loops.
 *
 * Every looping animation we draw is decoration: a flame on a coin's ring, a shine along a gold
 * gradient, a skeleton's shimmer. Under `prefers-reduced-motion: reduce` each one has to stop. Two
 * of them did not, because the stop was written on a shorter selector than the rule it meant to
 * stop: `.lr-rsvg .fl` cannot reach `.lr-rsvg[data-t="4"] .fl`, and `.hf path` cannot reach
 * `.hf .hf-m`. Both read as finished work in the stylesheet and in a diff, and both left a reader
 * with a pulsing ring and a flickering badge.
 *
 * So this does not grep for a stop. For each looping animation it works out whether a
 * reduced-motion declaration actually wins for that selector, the way the browser decides.
 *
 * A spinner is the exception, and it is deliberate: it is the only sign that work is happening, so
 * stopping it would leave a reader with no feedback rather than less motion. The board slows it
 * instead, and slowing counts here.
 *
 * What this cannot see: a loop assembled from two rules. `.hf path` sets `animation: hf-o 1.1s
 * infinite` and `.hf .hf-m` overrides only the name and duration, inheriting the `infinite` — so
 * the second rule reads as finite here, and its subject is `.hf-m` where the first's is `path`.
 * Telling those apart needs real selector matching against real elements, which is a browser's job,
 * not a stylesheet reader's. That flame was caught by holding a frame open with reduced motion on
 * and reading `animationName` off the element, and a loop built that way still has to be. Widening
 * the search to every named animation was tried and only produced noise: it cannot tell a flame
 * from a popover's one-shot entrance.
 */
const REDUCED = /prefers-reduced-motion:\s*reduce/;
const LOOPS = /animation(?:-iteration-count)?:[^;]*\binfinite\b/;

/**
 * A reduced-motion answer to a loop. Stopping and pausing are the obvious ones; slowing counts
 * because that is what the board does to a spinner, which has to keep saying that work is
 * happening. So does swapping the loop for a stepped one — `step-end` holds each frame and jumps,
 * which is movement a reader sees but not motion they feel.
 */
const CALMS = /animation(?:-name)?:\s*none|animation-play-state:\s*paused|animation-duration:|\bstep-end\b|\bstep-start\b|\bsteps\(/;

/** An `!important` declaration beats every normal one, whatever its selector weighs or where it sits. */
const LOUD = /!\s*important/;

/** A stop can omit restrictions from the loop selector, but cannot impose different ones. */
function reaches(stop: string, loop: string): boolean {
  const parts = (compound: string): readonly string[] => compound.match(/\[[^\]]+\]|::?[\w-]+(?:\([^)]*\))?|[.#][\w-]+|[\w-]+|\*/g) ?? [];
  const matches = (part: string, target: string) => {
    const present = parts(target);
    return parts(part).every((token) => token === "*" || present.includes(token));
  };
  const compounds = (selector: string) => selector.replace(/:global\(([^()]*)\)/g, "$1").replace(/\s*([>+~])\s*/g, " $1 ").split(/\s+/);
  const target = compounds(loop);
  const expected = compounds(stop);
  if (!matches(expected.pop() ?? "", target.pop() ?? "")) return false;
  while (expected.length > 0) {
    const part = expected.pop() ?? "";
    if (/^[>+~]$/.test(part)) {
      if (target.pop() !== part || !matches(expected.pop() ?? "", target.pop() ?? "")) return false;
      continue;
    }
    const match = target.findLastIndex((candidate) => matches(part, candidate));
    if (match < 0) return false;
    target.length = match;
  }
  return true;
}

test("a reduced-motion stop for one tier does not reach another tier", () => {
  const loop = '[data-blast-ui] .lr-rsvg[data-t="4"] .fl';
  assert.equal(reaches('[data-blast-ui] .lr-rsvg[data-t="3"] .fl', loop), false);
  assert.equal(reaches('[data-blast-ui] .lr-rsvg[data-t="4"] .fl', loop), true);
  assert.equal(reaches("[data-blast-ui] .fl", loop), true);
  assert.equal(reaches(".lr-rsvg .fl", loop), true);
});

type Candidate = Readonly<{ key: string; selector: string; index: number; important: boolean }>;

test("every looping animation on Home is stopped or slowed under reduced motion, by a rule that wins the cascade", () => {
  const loud: string[] = [];
  for (const sheet of homeSheets()) {
    const calm: Candidate[] = sheet.rules.flatMap((rule, index) =>
      REDUCED.test(rule.media) && CALMS.test(rule.body)
        ? split(rule.selector).flatMap((part) => keys(part).map((key) => ({ key, selector: part, index, important: LOUD.test(rule.body) })))
        : [],
    );
    sheet.rules.forEach((rule, index) => {
      if (REDUCED.test(rule.media) || !LOOPS.test(rule.body)) return;
      for (const part of split(rule.selector)) {
        const weight = specificity(part);
        for (const key of keys(part)) {
          const shouted = LOUD.test(rule.body);
          const reached = calm.some((answer) => {
            if (!reaches(answer.key, key)) return false;
            if (answer.important !== shouted) return answer.important;
            const order = higher(specificity(answer.selector), weight);
            return order > 0 || (order === 0 && answer.index > index);
          });
          if (!reached) loud.push(`${sheet.name}: ${key}`);
        }
      }
    });
  }
  assert.deepEqual(loud, [], "these keep looping for a reader who asked for less motion");
});
