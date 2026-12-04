import assert from "node:assert/strict";
import test from "node:test";

import { blastSheets, higher, keys, specificity, split } from "../../../test/fixtures/css-cascade.ts";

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

/**
 * The element a selector actually styles: its last compound, after the final combinator.
 *
 * A stop is often written plainly — `.fill { animation: none !important }` — against a loop that
 * qualifies the same element through an ancestor, `.svg[data-tier="4"] .fill`. Those style the same
 * thing, so comparing whole selectors would call a working stop missing. Comparing subjects asks
 * the question that matters, and keeps the one that matters most: `.hf path` and `.hf .hf-m` have
 * different subjects, which is exactly why that stop never reached that flame.
 */
function subject(selector: string): string {
  const parts = selector.split(/[\s>+~]+/).filter(Boolean);
  return parts[parts.length - 1] ?? selector;
}

type Candidate = Readonly<{ key: string; selector: string; index: number; important: boolean }>;

/**
 * The Create launch scene, which this reader cannot see is already stopped.
 *
 * `create.module.css` answers the whole scene in one rule: `.cr-launch * { animation: none
 * !important }`. An `!important` declaration beats every normal one whatever its selector weighs,
 * so the only question left is whether each of these elements sits inside `.cr-launch`, and each
 * one does: `CreatePublishProgress.tsx` renders `CreateLaunchScene` as its child, and the scene is
 * where the coins, the orbits, the sparks and the platform live. What this reader compares is
 * subjects, and that stop's subject is `*`, which matches nothing by name — telling `*` apart
 * from a class needs real elements, the same limit the note above describes.
 *
 * The rocket is the one outside `.cr-launch`, portalled elsewhere by `LaunchFlight.tsx`, and it is
 * answered twice over: the same block sets `.cr-launch-flight { display: none }`, and an element
 * with no box runs no animation at all, and the component returns null under reduced motion before
 * either rule is reached.
 *
 * So this list reads "cannot be seen from a stylesheet", not "not done". It stays listed so the
 * count can only fall: a new loop fails this test, and taking one off the list is how a fix is
 * recorded. The three that were genuinely unanswered were fixed on 2026-12-04 — Create's `.spin`
 * was dead CSS and went, Onboarding's spinner slows to 1.4s, and the Profile skeleton holds one
 * shade.
 */
const ELSEWHERE: readonly string[] = [
  "social/create/create.module.css: :global([data-blast-ui]) .cr-launch-coin-volume",
  "social/create/create.module.css: :global([data-blast-ui]) .cr-launch-orbit-one",
  "social/create/create.module.css: :global([data-blast-ui]) .cr-launch-orbit-two",
  "social/create/create.module.css: :global([data-blast-ui]) .cr-launch-spark",
  "social/create/create.module.css: :global([data-blast-ui]) .cr-launch-quote-volume",
  "social/create/create.module.css: :global([data-blast-ui]) .cr-launch-connect i",
  'social/create/create.module.css: :global([data-blast-ui]) .cr-launch[data-stage="2"] .cr-launch-platform > span',
  'social/create/create.module.css: :global([data-blast-ui]) .cr-launch[data-stage="3"] .cr-launch-platform > span',
  'social/create/create.module.css: :global([data-blast-ui]) .cr-launch-rocket[data-flying="true"]::before',
];

test("every looping animation is stopped or slowed under reduced motion, by a rule that wins the cascade", () => {
  const loud: string[] = [];
  for (const sheet of blastSheets()) {
    const calm: Candidate[] = sheet.rules.flatMap((rule, index) =>
      REDUCED.test(rule.media) && CALMS.test(rule.body)
        ? split(rule.selector).flatMap((part) => keys(part).map((key) => ({ key: subject(key), selector: part, index, important: LOUD.test(rule.body) })))
        : [],
    );
    sheet.rules.forEach((rule, index) => {
      if (REDUCED.test(rule.media) || !LOOPS.test(rule.body)) return;
      for (const part of split(rule.selector)) {
        const weight = specificity(part);
        for (const key of keys(part)) {
          const shouted = LOUD.test(rule.body);
          const reached = calm.some((answer) => {
            if (answer.key !== subject(key)) return false;
            if (answer.important !== shouted) return answer.important;
            const order = higher(specificity(answer.selector), weight);
            return order > 0 || (order === 0 && answer.index > index);
          });
          if (!reached) loud.push(`${sheet.name}: ${key}`);
        }
      }
    });
  }
  assert.deepEqual(
    loud.filter((one) => !ELSEWHERE.includes(one)),
    [],
    "these keep looping for a reader who asked for less motion",
  );
  assert.deepEqual(
    ELSEWHERE.filter((one) => !loud.includes(one)),
    [],
    "these were fixed: take them off the list rather than leaving it to drift",
  );
});
