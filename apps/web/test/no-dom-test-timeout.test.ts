import assert from "node:assert/strict";
import { glob, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(import.meta.url);
const WEB_ROOT = resolve(dirname(HERE), "..");

/** `test("name", { … timeout: … }, …)`, the form every option object in this repo's web tests uses. */
const OUTER_TIMEOUT = /\btest\(\s*(?:"[^"]*"|`[^`]*`)\s*,\s*\{[^}]*\btimeout\s*:/g;

/*
 * A test that mounts a React root must not carry an outer `timeout`.
 *
 * Node's runner has no default timeout, so one is always a deliberate addition, and on a test that
 * renders it buys nothing: the waits inside are bounded, and `waitFor` names what it waited for.
 * What an outer timeout adds is a failure mode, and it reaches past the test that carries it.
 *
 * When the budget runs out the runner stops awaiting the body but never cancels it. The body keeps
 * running, and its `act` scopes now interleave with the next test's. React restores its scope depth to
 * each scope's own entry value, so interleaving leaves the counter standing at one with no scope open;
 * every later `act` believes it is nested and skips the flush. Renders in that file stop committing
 * from there to the end of the process.
 *
 * On 2026-12-11 a 12-second budget on one WAL test, which uses 8.5 of those seconds on an idle box,
 * failed the next five tests in its file whenever the machine was busy. CI, with a box to itself, never
 * crossed the line, so the suite only ever broke on a developer's machine.
 *
 * Keyed on React, not on `installTestDom`, because the hazard is the act state: 39 files build their own
 * DOM without that helper, and two mount through a shared fixture that names no React import at all.
 */
test("no test that mounts a React root carries an outer timeout", async () => {
  // The matcher itself, so a change in house style cannot make this check quietly find nothing.
  assert.equal(`test("x", { timeout: 1 }, async (t) => {`.match(OUTER_TIMEOUT)?.length, 1, "the matcher no longer sees a plain offender");
  assert.equal(`test("x", async (t) => {`.match(OUTER_TIMEOUT), null, "the matcher now fires on an ordinary test");

  const offenders: string[] = [];
  let withRoot = 0;
  for await (const file of glob(["src/**/*.test.ts", "src/**/*.test.tsx", "test/**/*.test.ts", "test/**/*.test.tsx"], { cwd: WEB_ROOT })) {
    const path = resolve(WEB_ROOT, file);
    if (path === HERE) continue; // this file quotes offending samples on purpose
    const source = await readFile(path, "utf8");
    if (!source.includes("react-dom/client") && !/\bact\(/.test(source)) continue;
    withRoot += 1;
    for (const match of source.matchAll(OUTER_TIMEOUT)) offenders.push(`${file}: ${source.slice(match.index, match.index + 90).split("\n")[0]}`);
  }
  // Without this the check passes by scanning the wrong tree, which is how a guard stops guarding.
  assert.ok(withRoot > 100, `only ${withRoot} test files reach React, so the scan found the wrong tree`);
  assert.deepEqual(offenders, [], `give the waits inside the test their own budget instead:\n${offenders.join("\n")}`);
});
