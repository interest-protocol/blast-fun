import assert from "node:assert/strict";
import test from "node:test";

import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";

import nextConfig from "../next.config.ts";

async function redirects(phase: string): Promise<ReadonlyMap<string, string>> {
  const list = await nextConfig(phase).redirects!();
  return new Map(list.map(({ source, destination }) => [source, destination]));
}

test("a build with the Portfolio page has it at /portfolio, and old /trade links lead there", async () => {
  const dev = await redirects(PHASE_DEVELOPMENT_SERVER);
  assert.equal(dev.get("/trade"), "/portfolio");
  assert.equal(dev.has("/portfolio"), false);
});

test("a build without it still sends the previous site's address to Home", async () => {
  const production = await redirects(PHASE_PRODUCTION_BUILD);
  assert.equal(production.get("/portfolio"), "/");
  assert.equal(production.has("/trade"), false);
});
