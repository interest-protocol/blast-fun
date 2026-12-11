import assert from "node:assert/strict";
import { glob, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/*
 * A test that builds a DOM must not carry an outer `timeout`.
 *
 * Node's runner has no default timeout, so one is always a deliberate addition, and on a jsdom test it
 * buys nothing: every wait inside is already bounded by `waitFor` or `settleQueries`, which fail in
 * seconds and print what they waited for. What it adds is a failure mode. When the budget runs out the
 * runner abandons the body where it stands, usually inside `act`, and React's act queue stays open for
 * the rest of the process: every later test in that file renders into a document that never fills.
 *
 * On 2026-12-11 a 12-second budget on one WAL test, which uses 8.5 of those seconds on an idle box, took
 * the next five tests in its file down with it whenever the machine was busy. CI, with a box to itself,
 * stayed green throughout, so the suite only ever failed on a developer's machine.
 */
test("no test that builds a DOM carries an outer timeout", async () => {
  const offenders: string[] = [];
  let withDom = 0;
  for await (const file of glob(["src/**/*.test.ts", "src/**/*.test.tsx", "test/**/*.test.ts", "test/**/*.test.tsx"], { cwd: WEB_ROOT })) {
    const source = await readFile(resolve(WEB_ROOT, file), "utf8");
    if (!source.includes("installTestDom")) continue;
    withDom += 1;
    for (const match of source.matchAll(/\btest\(\s*(?:"[^"]*"|`[^`]*`)\s*,\s*\{[^}]*\btimeout\s*:/g)) {
      offenders.push(`${file}: ${source.slice(match.index, match.index + 90).split("\n")[0]}`);
    }
  }
  // Without this the check passes by finding nothing at all, which is how a guard quietly stops guarding.
  assert.ok(withDom > 50, `only ${withDom} test files build a DOM, so the scan found the wrong tree`);
  assert.deepEqual(offenders, [], `give the waits inside the test their own budget instead:\n${offenders.join("\n")}`);
});
