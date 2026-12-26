import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Source guards for the live layer (R3-60).
 *
 * - AC-1: a price tick never recolours the number: no keyframes anywhere in
 *   Blast mode animate `color` (the tint animates `background-color` only).
 * - AC-10 and §22.2: nothing invents data — no price walk, no commit
 *   simulation, no tape loop, no "last hour" counter, no demo hook, no random number.
 * - AC-8 and §22.1 defect 22: nothing starts a timer, interval or frame
 *   of its own, except the site registered below.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function files(dir: string, keep: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, keep));
    else if (keep(path)) out.push(path);
  }
  return out;
}

const isSource = (path: string) => /\.(ts|tsx)$/.test(path) && !/\.test\.tsx?$/.test(path);
test("AC-1: no keyframes in Blast mode recolour text; the tint animates the background only", () => {
  for (const path of files(ROOT, (each) => each.endsWith(".css"))) {
    const css = readFileSync(path, "utf8");
    for (const block of css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g)) {
      assert.doesNotMatch(block[2]!, /(^|[;{\s])color\s*:/, `${relative(ROOT, path)} @keyframes ${block[1]} changes a colour`);
    }
  }
});

function assertNoSyntheticData(name: string, source: string) {
  assert.doesNotMatch(source, /Math\.random/, `${name} draws a random number`);
  assert.doesNotMatch(source, /\b(bxPriceLoop|pxTick|pxSeed|gauss|tapeLoop|tapePush|applyCommit|lastHour|BX_DEMO|bxDemo)\b/, `${name} names a prototype-only loop`);
}

test("AC-10: no synthetic prices, tape, commits, demo hooks or randomness", () => {
  for (const path of files(ROOT, isSource)) {
    const source = readFileSync(path, "utf8");
    const name = relative(ROOT, path);
    assertNoSyntheticData(name, source);
  }
});

const WORKSPACE_SCHEDULERS = new Map<string, readonly Readonly<{ expression: string; reason: string }>[]>([
  ["workspace/live-read.ts", [{
    expression: "after: (run, ms) => setTimeout(run, ms),",
    reason: "the injectable live clock; the active read effect's disposer aborts and clears its one wait",
  }]],
]);

function assertRegisteredScheduling(name: string, source: string) {
  let checked = source.replace(/\s+/g, " ");
  for (const site of WORKSPACE_SCHEDULERS.get(name) ?? []) {
    assert.equal(checked.split(site.expression).length - 1, 1, `${name}: expected exactly one registered expression (${site.reason})`);
    checked = checked.replace(site.expression, "");
  }
  const raw = checked.match(/\b(window\.)?(setInterval|setTimeout|requestAnimationFrame)\s*\(/g) ?? [];
  assert.equal(raw.length, 0, `${name} schedules outside the registry: ${raw.join(", ")}`);
}

test("AC-8: Blast mode schedules nothing of its own outside the explicitly owned workspace sites", () => {
  for (const path of files(ROOT, (each) => isSource(each))) {
    assertRegisteredScheduling(relative(ROOT, path), readFileSync(path, "utf8"));
  }
});

test("AC-8: registered workspace sites reject extra, duplicated or changed scheduling and unknown workspace files", () => {
  for (const [name, sites] of WORKSPACE_SCHEDULERS) {
    const source = readFileSync(join(ROOT, name), "utf8");
    assert.doesNotThrow(() => assertRegisteredScheduling(name, source));
    for (const scheduler of ["setTimeout", "setInterval", "requestAnimationFrame"]) {
      assert.throws(() => assertRegisteredScheduling(name, `${source}\n${scheduler}(() => {}, 1);`), /schedules outside the registry/);
      assert.throws(() => assertRegisteredScheduling("workspace/unregistered.ts", `${scheduler}(() => {}, 1);`), /schedules outside the registry/);
    }
    for (const site of sites) {
      assert.throws(() => assertRegisteredScheduling(name, `${source}\n${site.expression}`), /expected exactly one registered expression/);
      assert.throws(() => assertRegisteredScheduling(name, source.replace(/\bsetTimeout\(run/, "setInterval(run")), /expected exactly one registered expression/);
    }
  }
});
