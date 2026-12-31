import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as turn } from "node:timers/promises";

import { createXFollowerCache } from "@blast/server/modules/social/home/x-followers.ts";
import { createSocialDataClient } from "@blast/server/modules/social/social-data/client.ts";
import { socialDataFixture } from "../../../../test/fixtures/social-data.ts";
import { creatorXLookup } from "./creator-x.ts";

const SUBJECT = "1893456789012345679";
const setup = (profiles: Record<string, { handle: string; followers: number }> = { [SUBJECT]: { handle: "Mira", followers: 5 } }) => {
  const provider = socialDataFixture({ profiles });
  const client = createSocialDataClient({ token: "fixture-key", fetch: provider.fetch });
  return { provider, client, resolve: creatorXLookup(client, 4) };
};

test("the lookup accepts handle case differences and returns the exact string ID", async () => {
  assert.equal(await setup().resolve("mira"), SUBJECT);
});

test("a lookup by numeric handle refuses a profile with a different handle", async () => {
  await assert.rejects(setup({ "12345678": { handle: "SomebodyElse", followers: 5 } }).resolve("12345678"), { code: "creator_x_unavailable" });
});

test("a cancelled publisher leaves the shared lookup running for another publisher", async () => {
  const { provider, resolve } = setup();
  const gate = Promise.withResolvers<void>();
  provider.state.gate = gate.promise;
  const first = new AbortController();
  const second = new AbortController();
  const cancelled = resolve("Mira", first.signal);
  const waiting = resolve("mira", second.signal);
  while (provider.count("handle") === 0) await turn();
  first.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  gate.resolve();
  assert.equal(await waiting, SUBJECT);
  assert.equal(provider.count("handle"), 1);
});

test("every assignment reads the handle's owner now, never Home's cached profile", async () => {
  const { provider, client, resolve } = setup();
  const home = createXFollowerCache({ client, dailyLookups: 10 });
  home.handles([SUBJECT]);
  await home.settled();
  assert.equal(home.handles([SUBJECT]).get(SUBJECT), "Mira");
  assert.equal(await resolve("mira"), SUBJECT);
  assert.equal(provider.count("handle"), 1, "the cached profile did not answer it");

  // Mira renames and somebody else takes the handle.
  provider.state.profiles.set(SUBJECT, { handle: "mira_new", followers: 5 });
  provider.state.profiles.set("222", { handle: "mira", followers: 1 });
  assert.equal(home.handles([SUBJECT]).get(SUBJECT), "Mira", "Home may still show the old handle");
  assert.equal(await resolve("mira"), "222");
  // Then the handle is dropped: no one gets the fees.
  provider.state.profiles.delete("222");
  assert.equal(await resolve("mira"), null);
  assert.equal(provider.count("handle"), 3);
});

test("an assignment that cannot be checked is refused with the wait, and works again after a top-up", async () => {
  const { provider, resolve } = setup();
  provider.state.failures.push({ status: 429, headers: { "retry-after": "2" } });
  await assert.rejects(resolve("mira"), { code: "creator_x_unavailable", status: 503, retryAfterSeconds: 2 });
  const empty = setup();
  empty.provider.state.balanceUsd = 0;
  await assert.rejects(empty.resolve("mira"), { code: "creator_x_unavailable", retryAfterSeconds: 5 });
  empty.provider.state.balanceUsd = 1;
  assert.equal(await empty.resolve("mira"), SUBJECT);
  for (const failure of ["malformed", { status: 404 }] as const) {
    empty.provider.state.failures.push(failure);
    await assert.rejects(empty.resolve("mira"), { code: "creator_x_unavailable" });
  }
  await assert.rejects(creatorXLookup(null, 1)("mira"), { code: "creator_x_unavailable" });
});
