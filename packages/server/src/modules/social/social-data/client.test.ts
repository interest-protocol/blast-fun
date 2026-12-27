import assert from "node:assert/strict";
import test from "node:test";

import { socialDataFixture } from "../../../../test/fixtures/social-data.ts";
import { ASSIGN_TRIAL_MS, BALANCE_FRESH_MS, createSocialDataClient, DISPLAY_WAIT_MAX_MS, DISPLAY_WAIT_MS, RATE_WAIT_MS, retryAfterMs, type SocialDataClient } from "./client.ts";
import { memorySocialDataStore, type SocialDataStore } from "./store.ts";

const PROFILES = { "11": { handle: "Mira", followers: 48_000 }, "12": { handle: "kai", followers: 7 } };

/** `count` backend processes over one shared store and one SocialData account. */
function fleet(provider: ReturnType<typeof socialDataFixture>, count = 4) {
  const clock = { ms: Date.UTC(2026, 11, 27, 12) };
  const now = () => clock.ms;
  const store = memorySocialDataStore(now);
  const workers = Array.from({ length: count }, () => createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch, now }));
  return { clock, store, workers: workers as [SocialDataClient, ...SocialDataClient[]] };
}

test("one 402 stops every process's display calls; an assignment's answer or a balance read reopens them", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const { clock, workers } = fleet(provider);
  assert.equal(await workers[0].displayBlock(), null);
  provider.state.balanceUsd = 0;
  assert.equal((await workers[0].usersByIds(["11"])).kind, "refused");
  for (const worker of workers) assert.equal((await worker.displayBlock())?.reason, "no_credits");
  assert.equal(provider.count("ids"), 1, "the other processes learned it without a call of their own");

  // Balance reads happen on demand, and further apart each time.
  const balanceReads = provider.count("balance");
  for (let minute = 0; minute < 60; minute += 1) {
    clock.ms += 60_000;
    for (const worker of workers) await worker.displayBlock();
  }
  assert.equal(provider.count("ids"), 1);
  assert.equal(provider.count("balance") - balanceReads, 7, "an hour without credits: at 1, 3, 7, 15, 30, 45 and 60 minutes");

  provider.state.balanceUsd = 5;
  clock.ms += DISPLAY_WAIT_MAX_MS;
  assert.equal(await workers[3]!.displayBlock(), null, "a balance read shows the credits are back");
  assert.equal((await workers[2]!.usersByIds(["11"])).kind, "ok");

  provider.state.balanceUsd = 0;
  await workers[0].usersByIds(["11"]);
  provider.state.balanceUsd = 5;
  assert.equal((await workers[1]!.userByHandle("mira")).kind, "ok", "an assignment does not wait for the display calls' turn");
  assert.equal(await workers[0].displayBlock(), null, "and its answer reopens them");
});

test("without credits the fleet tries one assignment lookup every five seconds", async () => {
  const provider = socialDataFixture({ profiles: PROFILES, balanceUsd: 0 });
  const { clock, workers } = fleet(provider);
  assert.deepEqual(await workers[0].userByHandle("mira"), { kind: "refused", status: 402, retryAfterMs: ASSIGN_TRIAL_MS });
  const answers = await Promise.all(workers.map((worker) => worker.userByHandle("kai")));
  assert.deepEqual(answers.map((answer) => answer.kind).toSorted(), ["blocked", "blocked", "blocked", "refused"]);
  assert.equal(provider.count("handle"), 2);
  provider.state.balanceUsd = 1;
  clock.ms += ASSIGN_TRIAL_MS;
  assert.equal((await workers[2]!.userByHandle("mira")).kind, "ok");
  const recovered = await Promise.all(workers.map((worker) => worker.userByHandle("kai")));
  assert.ok(recovered.every((answer) => answer.kind === "ok"), "after recovery nobody is held back");
});

test("the last credits are kept for assignments", async () => {
  const provider = socialDataFixture({ profiles: PROFILES, balanceUsd: 0.05 });
  const { clock, workers } = fleet(provider);
  assert.equal((await workers[0].displayBlock())?.reason, "low_credits");
  assert.equal((await workers[1]!.displayBlock())?.kind, "blocked");
  assert.equal(provider.count("balance"), 1);
  assert.equal((await workers[1]!.userByHandle("mira")).kind, "ok");
  assert.equal(provider.count("ids"), 0);
  // Falling under the reserve is noticed on the next balance read, before the account is empty.
  provider.state.balanceUsd = 1;
  clock.ms += DISPLAY_WAIT_MS;
  assert.equal(await workers[0].displayBlock(), null);
  provider.state.balanceUsd = 0.09;
  clock.ms += BALANCE_FRESH_MS;
  assert.equal((await workers[2]!.displayBlock())?.reason, "low_credits");
});

test("a 429 holds every call for the time SocialData names, or a minute", async () => {
  for (const [headers, waitMs] of [[{ "retry-after": "7" }, 7_000], [undefined, RATE_WAIT_MS]] as const) {
    const provider = socialDataFixture({ profiles: PROFILES });
    const { clock, workers } = fleet(provider);
    provider.state.failures.push({ status: 429, headers });
    assert.deepEqual(await workers[0].userByHandle("mira"), { kind: "refused", status: 429, retryAfterMs: waitMs });
    assert.deepEqual(await workers[1]!.userByHandle("mira"), { kind: "blocked", reason: "rate_limited", retryAfterMs: waitMs });
    assert.equal((await workers[2]!.displayBlock())?.reason, "rate_limited");
    assert.equal(provider.calls.length, 1);
    clock.ms += waitMs;
    assert.equal((await workers[3]!.userByHandle("mira")).kind, "ok");
  }
  const nowMs = Date.UTC(2026, 11, 27, 12);
  assert.equal(retryAfterMs(new Date(nowMs + 30_000).toUTCString(), nowMs), 30_000);
  assert.equal(retryAfterMs("86400", nowMs), 60 * 60_000, "bounded");
  assert.equal(retryAfterMs("0", nowMs), 1_000);
  assert.equal(retryAfterMs("soon", nowMs), null);
});

test("a server error is tried once more for an assignment; an outage never opens the credits breaker", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const { workers } = fleet(provider);
  provider.state.failures.push({ status: 500 });
  assert.equal((await workers[0].userByHandle("mira")).kind, "ok");
  assert.equal(provider.count("handle"), 2);
  provider.state.failures.push({ status: 503 }, { status: 503 });
  assert.equal((await workers[0].userByHandle("mira")).kind, "refused");
  provider.state.failures.push("timeout");
  assert.equal((await workers[0].userByHandle("mira")).kind, "unknown");
  assert.equal(provider.count("handle"), 5);
  assert.equal((await workers[1]!.userByHandle("mira")).kind, "ok");
});

test("an assignment works while the shared store is away, and the process still remembers a 402", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const down = async () => { throw new Error("store away"); };
  const store: SocialDataStore = { get: down, set: down, remove: down, add: down, lease: down };
  const client = createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch });
  assert.equal((await client.userByHandle("mira")).kind, "ok");
  provider.state.balanceUsd = 0;
  await client.userByHandle("mira");
  await client.userByHandle("mira");
  assert.equal((await client.userByHandle("mira")).kind, "blocked");
  assert.equal(provider.count("handle"), 3);
});

test("the call metric counts what was asked, returned and missing, and never names an account", async (t) => {
  const lines: Record<string, unknown>[] = [];
  const metrics = process.env.MISSION_CONTROL_METRICS;
  process.env.MISSION_CONTROL_METRICS = "on";
  t.after(() => { if (metrics === undefined) delete process.env.MISSION_CONTROL_METRICS; else process.env.MISSION_CONTROL_METRICS = metrics; });
  for (const level of ["info", "warn", "error"] as const) t.mock.method(console, level, (line: string) => { lines.push(JSON.parse(line)); });
  const provider = socialDataFixture({ profiles: PROFILES });
  const { workers } = fleet(provider);
  await workers[0].usersByIds(["11", "12", "9900990099"]);
  await workers[0].usersByIds(["9900990099"]);
  await workers[0].userByHandle("mira");
  await workers[0].userByHandle("nobody_here");
  provider.state.balanceUsd = 0;
  await workers[0].userByHandle("mira");
  const calls = lines.filter((line) => line.metric === "social.social_data.call")
    .map(({ endpoint, outcome, status, requested, returned, missing, noData }) => [endpoint, outcome, status, requested, returned, missing, noData]);
  assert.deepEqual(calls, [
    ["users_by_ids", "ok", 200, 3, 2, 1, false],
    ["users_by_ids", "ok", 200, 1, 0, 1, true],
    ["user_by_handle", "ok", 200, 1, 1, 0, false],
    ["user_by_handle", "not_found", 404, 1, 0, 1, true],
    ["user_by_handle", "refused", 402, 1, 0, 0, false],
  ]);
  assert.doesNotMatch(JSON.stringify(lines), /mira|kai|nobody_here|9900990099|fixture-key/i);
});
