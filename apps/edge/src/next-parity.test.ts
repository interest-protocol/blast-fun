import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * The Worker skips the shared copy for the bots Next renders differently,
 * using Next's own test. That only matches the origin while both run the same
 * Next with the same bot list.
 */
test("the Worker's Next and bot list match the web app's", () => {
  const version = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")).dependencies.next;
  assert.equal(version("../package.json"), version("../../web/package.json"));
  assert.doesNotMatch(readFileSync(new URL("../../web/next.config.ts", import.meta.url), "utf8"), /htmlLimitedBots/);
});
