import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * The turn's travel has to happen while the figure is solid. The first slide shipped with an 80ms
 * delay on both properties and a hard ease-out, which left 0.00px of the 5.25px rise visible: Jose
 * reported it as no animation at all on a real phone. Arithmetic, not taste, so it gets a test.
 */
const css = readFileSync(new URL("./CoinMeta.module.css", import.meta.url), "utf8");

function arriving(): string {
  const at = css.indexOf("[data-on] {", css.indexOf("[data-rotating] .slot > *"));
  assert.ok(at > 0, "the arriving figure's rule is still here");
  const rule = css.slice(at, css.indexOf("}", at));
  const line = rule.split("\n").find((l) => l.trim().startsWith("transition:"));
  assert.ok(line, `the arriving figure still declares a transition, got ${JSON.stringify(rule)}`);
  return line.trim();
}

const ms = (part: string): readonly [number, number] => {
  const times = [...part.matchAll(/([\d.]+)(ms|s)\b/g)].map(([, n, unit]) => Number(n) * (unit === "s" ? 1000 : 1));
  return [times[0] ?? 0, times[1] ?? 0] as const; // duration, delay
};

test("the figure is solid well before its travel is spent, or the slide is invisible", () => {
  const line = arriving();
  const parts = line.replace(/^transition:\s*/, "").replace(/;$/, "").split(/,(?![^(]*\))/);
  const opacity = parts.find((p) => p.includes("opacity"));
  const transform = parts.find((p) => p.includes("transform"));
  assert.ok(opacity && transform, `the turn still moves and fades, got ${line}`);
  const [fade, fadeDelay] = ms(opacity);
  const [travel, travelDelay] = ms(transform);
  const solid = fadeDelay + fade;
  const spent = travelDelay + travel;
  assert.ok(solid < spent * 0.4, `the figure is solid at ${solid}ms of a ${spent}ms travel: too late to see it move, got ${line}`);
  // An ease-out front-loads the distance into the part nobody can see. Linear keeps it on screen.
  assert.ok(/transform[^,]*\blinear\b/.test(line), `the travel stays linear, or the distance moves into the invisible part, got ${line}`);
});
