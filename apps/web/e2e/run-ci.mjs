// The browser specs CI runs: `pages` opens every page, `K/N` runs a share of the others.
//   npm run test:e2e:ci -w @blast/web -- pages
//   npm run test:e2e:ci -w @blast/web -- 1/2
// `not-in-ci.json` names, by file, the tests that fell behind the site while nothing ran them. It only shrinks
// (`scripts/ledger-growth.test.mjs`): take a name off once its test passes again. A new test runs from its first day.
import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../", import.meta.url));
const share = process.argv[2] ?? "1/1";
const specs = globSync("e2e/**/*.spec.ts", { cwd: web }).sort();
const behind = Object.entries(JSON.parse(readFileSync(new URL("not-in-ci.json", import.meta.url), "utf8")));
for (const [file] of behind) if (!specs.includes(file)) throw new Error(`${file} is gone: take it off not-in-ci.json`);
const isPages = (file) => file.startsWith("e2e/pages/");
const [index, total] = share.split("/").map(Number);
const chosen = share === "pages" ? specs.filter(isPages)
  : specs.filter((file) => !isPages(file)).filter((_, at) => at % total === index - 1);
if (!chosen.length) throw new Error(`No browser spec to run for ${share}`);

// The stub is up before the site is. Then: `next dev` builds a page at its first request, which can take longer than a test waits.
const site = process.env.E2E_BASE_URL ?? "http://localhost:3918";
for (let tries = 0; tries < 60; tries++) {
  if (await fetch(new URL("/no-such-page", site), { signal: AbortSignal.timeout(180_000) }).then(() => true, () => false)) break;
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}
const { PAGES } = await import("./pages/addresses.ts");
for (const path of [...Object.values(PAGES), "/dev/ui/frame/bridge-live", "/no-such-page"]) {
  const started = performance.now();
  let status;
  // A rewritten address, such as a profile's, gives up on a slow first build: the second request finds it built.
  for (let tries = 0; tries < 3 && !(status < 500); tries++) {
    ({ status } = await fetch(new URL(path, site), { signal: AbortSignal.timeout(180_000) }).catch(({ message }) => ({ status: message })));
  }
  console.log(`${status} ${path} in ${((performance.now() - started) / 1000).toFixed(1)}s`);
}
// What a page asks for once it runs, such as the live prices' ticket, is built at its first use too. A share's first test waited for that
// longer than it may. So a browser opens Home and Launch first, and asks nobody but this machine.
const { chromium } = await import("playwright-core");
const { chromePath } = await import("./lib/chrome.ts");
const browser = await chromium.launch({ executablePath: chromePath() });
const visitor = await browser.newPage();
await visitor.route((url) => url.hostname !== new URL(site).hostname && url.hostname !== "127.0.0.1", (route) => route.abort());
for (const path of ["/", "/launch"]) {
  const started = performance.now();
  const settled = await visitor.goto(new URL(path, site).href, { waitUntil: "networkidle", timeout: 90_000 }).then(() => "settled", ({ name }) => name);
  console.log(`${settled} ${path} in a browser in ${((performance.now() - started) / 1000).toFixed(1)}s`);
}
await browser.close();

const state = mkdtempSync(join(tmpdir(), "e2e-"));
/** Runs one file. A second run repeats only what failed: the state file remembers the rest. */
function passes(file) {
  const behindHere = (behind.find(([name]) => name === file)?.[1] ?? [])
    .map((name) => `--test-skip-pattern=/^${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$/`);
  return spawnSync(process.execPath, [
    "--no-warnings", "--import", "../../scripts/test-tsx-hooks.mjs", "--import", "./test/register-listed-coins.mjs",
    "--test", "--test-timeout=180000", "--experimental-strip-types",
    `--test-rerun-failures=${join(state, file.replaceAll("/", "_"))}.json`, ...behindHere, file,
  ], { cwd: web, stdio: "inherit" }).status === 0;
}
const failed = [];
for (const file of chosen) {
  if (passes(file)) continue;
  console.log(`${file}: once more for what failed`);
  if (passes(file)) console.log(`${file}: passed the second time, so a test in it is not steady`);
  else failed.push(file);
}
if (failed.length) {
  console.error(`Failed twice: ${failed.join(", ")}`);
  process.exit(1);
}
