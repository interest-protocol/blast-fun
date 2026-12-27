// Runs each unit test file a change adds or edits five times at once. A test that waits for the clock and not for what
// it checks passes alone and fails on a busy machine, later, in somebody else's change.
//
//   node scripts/steady-tests.mjs --base <ref>
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { git } from "./eslint/git-env.mjs";

const TIMES = 5;
/** A move of a whole folder changes many files and no test: a share of them says enough. */
const MOST_FILES = 40;

/** The unit test files among these, by workspace. Tests with a database or a browser have their own lanes. */
export function unitTests(files) {
  const byWorkspace = {};
  for (const file of files) {
    const [, workspace, path] = /^((?:apps|packages)\/[^/]+)\/((?:src|test)\/.+\.test\.tsx?)$/.exec(file) ?? [];
    if (!workspace || /\.(integration|external)\.test\./.test(path)) continue;
    (byWorkspace[workspace] ??= []).push(path);
  }
  return byWorkspace;
}

/** The workspace's own `test` command with these files in place of its own. */
export function commandFor(script, files) {
  const own = script.split(" && ").at(-1).replaceAll(/\$\{BLAST_TEST_SHARD[^}]*\}/g, "");
  const flags = own.split(" ").filter((word) => word && !/\.test\.[a-z]+'?$/.test(word));
  return [...flags, ...files.map((file) => `'${file}'`)].join(" ");
}

const run = (command, cwd) => new Promise((resolve) => {
  let output = "";
  const child = spawn("bash", ["-c", command], { cwd });
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  child.on("close", (code) => resolve({ code, output }));
});

if (import.meta.main) {
  const { values: { base } } = parseArgs({ options: { base: { type: "string" } } });
  const changed = git(["diff", "--name-only", "-z", "--diff-filter=AMR", base, "HEAD"], { cwd: process.cwd() }).split("\0").filter((file) => existsSync(file));
  const tests = Object.entries(unitTests(changed));
  let isSteady = true;
  for (const [workspace, all] of tests) {
    const files = all.slice(0, MOST_FILES);
    const command = commandFor(JSON.parse(readFileSync(`${workspace}/package.json`, "utf8")).scripts.test, files);
    const failed = (await Promise.all(Array.from({ length: TIMES }, () => run(command, workspace)))).filter(({ code }) => code !== 0);
    console.log(`${workspace}: ${files.length} of ${all.length} changed test files, ${TIMES - failed.length} of ${TIMES} runs passed`);
    if (failed.length) {
      isSteady = false;
      console.error(failed[0].output.slice(-6_000));
    }
  }
  if (!tests.length) console.log("No unit test changed.");
  if (!isSteady) {
    console.error("A changed test fails when the machine is busy. Wait for what the test checks, not for a time.");
    process.exit(1);
  }
}
