import assert from "node:assert/strict";
import test from "node:test";

import { socialDataFixture } from "../../../../test/fixtures/social-data.ts";
import { ASSIGN_TRIAL_MS, BALANCE_FRESH_MS, createSocialDataClient, DISPLAY_PER_MINUTE, DISPLAY_WAIT_MAX_MS, DISPLAY_WAIT_MS, RATE_WAIT_MS, RESERVE_LOOKUPS, retryAfterMs, type SocialDataClient } from "./client.ts";
import { memorySocialDataStore, type SocialDataStore } from "./store.ts";

const PROFILES = { "11": { handle: "Mira", followers: 48_000 }, "12": { handle: "kai", followers: 7 } };

/** `count` backend processes over one shared store and one SocialData account. */
function fleet(provider: ReturnType<typeof socialDataFixture>, count = 4) {
  const clock = { ms: Date.UTC(2026, 11, 27, 12) };
  const now = () => clock.ms;
  const store = memorySocialDataStore(now);
  provider.state.now = now;
  const workers = Array.from({ length: count }, () => createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch, now }));
  return { clock, store, workers: workers as [SocialDataClient, ...SocialDataClient[]] };
}

test("one 402 stops every process's display calls; an assignment's answer or a balance read reopens them", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const { clock, workers } = fleet(provider);
  assert.equal(await workers[0].displayBlock(1), null);
  provider.state.balanceUsd = 0;
  assert.equal((await workers[0].usersByIds(["11"])).kind, "refused");
  for (const worker of workers) assert.equal((await worker.displayBlock(1))?.reason, "no_credits");
  assert.equal(provider.count("ids"), 1, "the other processes learned it without a call of their own");

  // Balance reads happen on demand, and further apart each time.
  const balanceReads = provider.count("balance");
  for (let minute = 0; minute < 60; minute += 1) {
    clock.ms += 60_000;
    for (const worker of workers) await worker.displayBlock(1);
  }
  assert.equal(provider.count("ids"), 1);
  assert.equal(provider.count("balance") - balanceReads, 7, "an hour without credits: at 1, 3, 7, 15, 30, 45 and 60 minutes");

  provider.state.balanceUsd = 5;
  clock.ms += DISPLAY_WAIT_MAX_MS;
  assert.equal(await workers[3]!.displayBlock(1), null, "a balance read shows the credits are back");
  assert.equal((await workers[2]!.usersByIds(["11"])).kind, "ok");

  provider.state.balanceUsd = 0;
  await workers[0].usersByIds(["11"]);
  provider.state.balanceUsd = 5;
  assert.equal((await workers[1]!.userByHandle("mira")).kind, "ok", "an assignment does not wait for the display calls' turn");
  assert.equal(await workers[0].displayBlock(1), null, "and its answer reopens them");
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
  assert.equal((await workers[0].displayBlock(1))?.reason, "low_credits");
  assert.equal((await workers[1]!.displayBlock(1))?.kind, "blocked");
  assert.equal(provider.count("balance"), 1);
  assert.equal((await workers[1]!.userByHandle("mira")).kind, "ok");
  assert.equal(provider.count("ids"), 0);
  // Falling under the reserve is noticed on the next balance read, before the account is empty.
  provider.state.balanceUsd = 1;
  clock.ms += DISPLAY_WAIT_MS;
  assert.equal(await workers[0].displayBlock(1), null);
  provider.state.balanceUsd = 0.09;
  clock.ms += BALANCE_FRESH_MS;
  assert.equal((await workers[2]!.displayBlock(1))?.reason, "low_credits");
});

test("display batches never spend the reserve between two balance reads", async () => {
  const batch = Array.from({ length: 100 }, (_, index) => String(index + 1));
  const provider = socialDataFixture({ profiles: Object.fromEntries(batch.map((id) => [id, { handle: `user_${id}`, followers: 1 }])), balanceUsd: (RESERVE_LOOKUPS + 250) * 0.0002 });
  const { workers } = fleet(provider);
  let sent = 0;
  for (; sent < 10 && await workers[sent % 4]!.displayBlock(100) === null; sent += 1) await workers[sent % 4]!.usersByIds(batch);
  assert.equal(sent, 2);
  assert.ok(provider.state.balanceUsd >= RESERVE_LOOKUPS * 0.0002);
});

test("assignments count against the balance display batches rely on", async () => {
  const batch = Array.from({ length: 100 }, (_, index) => String(index + 1));
  const provider = socialDataFixture({ profiles: { ...Object.fromEntries(batch.map((id) => [id, { handle: `user_${id}`, followers: 1 }])) }, balanceUsd: (RESERVE_LOOKUPS + 125) * 0.0002 });
  const { workers } = fleet(provider);
  assert.equal(await workers[0].displayBlock(25), null);
  await workers[0].usersByIds(batch.slice(0, 25));
  for (let sent = 0; sent < 50; sent += 1) await workers[sent % 4]!.userByHandle("user_1");
  assert.equal((await workers[1]!.displayBlock(100))?.reason, "low_credits");
  assert.equal(provider.count("ids"), 1);
});

test("a 429 or 402 met while the balance is read stops the batch", async () => {
  for (const [status, reason] of [[429, "rate_limited"], [402, "no_credits"]] as const) {
    const provider = socialDataFixture({ profiles: PROFILES });
    const { workers: [one, two] } = fleet({ ...provider, fetch: async (url, init) => {
      if (!url.endsWith("/user/balance")) return provider.fetch(url, init);
      provider.state.failures.push({ status });
      await two!.userByHandle("kai");
      return provider.fetch(url, init);
    } });
    const block = await one.displayBlock(1);
    assert.equal(block?.reason, reason);
  }
});

test("a trial answered with something else is no recovery, and counts no profile", async () => {
  const provider = socialDataFixture({ profiles: PROFILES, balanceUsd: 0 });
  const { clock, workers } = fleet(provider);
  await workers[0].userByHandle("mira");
  for (const failure of ["malformed", { status: 404 }] as const) {
    provider.state.failures.push(failure);
    assert.equal((await workers[1]!.userByHandle("mira")).kind, "unknown");
    assert.equal((await workers[2]!.userByHandle("mira")).kind, "blocked", "the breaker is still open");
    clock.ms += ASSIGN_TRIAL_MS;
  }
  assert.equal((await workers[2]!.userByHandle("mira")).kind, "refused");
});

test("display batches leave most of the account's requests a minute to assignments", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const { clock, workers } = fleet(provider);
  // The first also reads the balance, which takes a request too.
  for (let sent = 0; sent < DISPLAY_PER_MINUTE - 1; sent += 1) assert.equal(await workers[sent % 4]!.displayBlock(1), null);
  const block = await workers[0].displayBlock(1);
  assert.equal(block?.reason, "waiting");
  assert.equal((await workers[0].userByHandle("mira")).kind, "ok");
  clock.ms += block!.retryAfterMs;
  assert.equal(await workers[1]!.displayBlock(1), null);
});

test("the longest of two waits holds, and a retry respects one met meanwhile", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const { workers } = fleet(provider);
  provider.state.failures.push({ status: 429, headers: { "retry-after": "60" } }, { status: 429, headers: { "retry-after": "7" } });
  await Promise.all([workers[0].userByHandle("mira"), workers[1]!.userByHandle("kai")]);
  assert.deepEqual(await workers[2]!.userByHandle("mira"), { kind: "blocked", reason: "rate_limited", retryAfterMs: 60_000 });

  const other = socialDataFixture({ profiles: PROFILES });
  const { workers: [one, two] } = fleet(other);
  other.state.failures.push({ status: 500 }, { status: 429 });
  const retried = one.userByHandle("mira");
  await two!.userByHandle("kai");
  assert.equal((await retried).kind, "blocked");
  assert.equal(other.count("handle"), 2);
});

test("a 429 holds every call for the time SocialData names, or a minute", async () => {
  for (const [headers, waitMs] of [[{ "retry-after": "7" }, 7_000], [undefined, RATE_WAIT_MS]] as const) {
    const provider = socialDataFixture({ profiles: PROFILES });
    const { clock, workers } = fleet(provider);
    provider.state.failures.push({ status: 429, headers });
    assert.deepEqual(await workers[0].userByHandle("mira"), { kind: "refused", status: 429, retryAfterMs: waitMs });
    assert.deepEqual(await workers[1]!.userByHandle("mira"), { kind: "blocked", reason: "rate_limited", retryAfterMs: waitMs });
    assert.equal((await workers[2]!.displayBlock(1))?.reason, "rate_limited");
    assert.equal(provider.calls.length, 1);
    clock.ms += waitMs;
    assert.equal((await workers[3]!.userByHandle("mira")).kind, "ok");
  }
  const nowMs = Date.UTC(2026, 11, 27, 12);
  assert.equal(retryAfterMs(new Date(nowMs + 30_000).toUTCString(), nowMs), 30_000);
  assert.equal(retryAfterMs("7200", nowMs), 2 * 60 * 60_000);
  assert.equal(retryAfterMs("999999", nowMs), 24 * 60 * 60_000, "bounded");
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

test("an assignment's second try closes a breaker that opened after its first", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const { store, workers } = fleet(provider);
  provider.state.failures.push({ status: 500 }, { status: 402 });
  const retried = workers[0].userByHandle("mira");
  assert.equal((await workers[1]!.userByHandle("kai")).kind, "refused");
  assert.deepEqual(await store.get(["credits"]), ["empty"]);
  assert.equal((await retried).kind, "ok");
  assert.deepEqual(await store.get(["credits"]), [null]);
});

test("an assignment works while the shared store is away, and the process still remembers a 402", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const down = async () => { throw new Error("store away"); };
  const store: SocialDataStore = { get: down, set: down, extend: down, remove: down, add: down, spend: down, lease: down };
  const client = createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch });
  assert.equal((await client.userByHandle("mira")).kind, "ok");
  provider.state.balanceUsd = 0;
  await client.userByHandle("mira");
  await client.userByHandle("mira");
  assert.equal((await client.userByHandle("mira")).kind, "blocked");
  assert.equal(provider.count("handle"), 3);
});

test("what a process learned while the shared store was away reaches the others when it is back", async () => {
  for (const status of [402, 429]) {
    const provider = socialDataFixture({ profiles: PROFILES });
    const memory = memorySocialDataStore();
    let away = true;
    const guard = <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) => async (...args: Args) => {
      if (away) throw new Error("store away");
      return run(...args);
    };
    const store: SocialDataStore = { get: guard(memory.get), set: guard(memory.set), extend: guard(memory.extend), remove: guard(memory.remove), add: guard(memory.add), spend: guard(memory.spend), lease: guard(memory.lease) };
    const [one, two] = [0, 1].map(() => createSocialDataClient({ token: "fixture-key", store, fetch: provider.fetch }));
    provider.state.failures.push({ status });
    await one!.userByHandle("mira");
    away = false;
    if (status === 402) {
      // Outage answers say nothing about credits, so the mark can only be the one met earlier.
      provider.state.failures.push({ status: 503 }, { status: 503 });
      assert.equal((await one!.userByHandle("mira")).kind, "refused");
      assert.deepEqual(await memory.get(["credits"]), ["empty"]);
      provider.state.balanceUsd = 0;
    }
    assert.equal((await one!.displayBlock(1))?.reason, status === 402 ? "no_credits" : "rate_limited");
    assert.equal((await two!.displayBlock(1))?.reason, status === 402 ? "no_credits" : "rate_limited");
    assert.equal(provider.count("ids"), 0);
  }
});

test("a wait that ended while the shared store was away does not cut a newer, longer one", async () => {
  const provider = socialDataFixture({ profiles: PROFILES });
  const clock = { ms: Date.UTC(2026, 11, 27, 12) };
  const now = () => clock.ms;
  const memory = memorySocialDataStore(now);
  let away = true;
  const flaky = Object.fromEntries(Object.entries(memory).map(([name, run]) => [name, async (...args: never[]) => {
    if (away) throw new Error("store away");
    return (run as (...args: never[]) => unknown)(...args);
  }])) as unknown as SocialDataStore;
  const one = createSocialDataClient({ token: "fixture-key", store: flaky, fetch: provider.fetch, now });
  const two = createSocialDataClient({ token: "fixture-key", store: memory, fetch: provider.fetch, now });
  provider.state.failures.push({ status: 429, headers: { "retry-after": "7" } }, { status: 429, headers: { "retry-after": "3600" } });
  await one.userByHandle("mira");
  await two.userByHandle("mira");
  clock.ms += 10_000;
  away = false;
  assert.deepEqual(await one.userByHandle("mira"), { kind: "blocked", reason: "rate_limited", retryAfterMs: 3_590_000 });
  assert.equal((await two.userByHandle("mira")).kind, "blocked");
  away = true;
  assert.equal((await one.userByHandle("mira")).kind, "blocked", "a wait it only read about holds when the store goes away again");
  away = false;
  await memory.remove(["rate"]);
  assert.equal((await one.userByHandle("mira")).kind, "blocked", "or drops it");
  assert.equal(provider.count("handle"), 2);
});

test("empty answers past three an hour cost credits, and the metrics count them", async () => {
  const provider = socialDataFixture({ balanceUsd: 1 });
  const { clock, workers } = fleet(provider);
  for (let asked = 0; asked < 5; asked += 1) await workers[0].userByHandle("nobody");
  assert.equal(Math.round((1 - provider.state.balanceUsd) / 0.0002), 2);
  clock.ms += 60 * 60_000;
  await workers[0].userByHandle("nobody");
  assert.equal(Math.round((1 - provider.state.balanceUsd) / 0.0002), 2);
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

  const unreadable = createSocialDataClient({ token: "fixture-key", fetch: async () => Response.json({ balance: "5" }) });
  assert.equal((await unreadable.displayBlock(1))?.reason, "waiting");
  const balance = lines.filter((line) => line.metric === "social.social_data.call").at(-1);
  assert.deepEqual([balance?.endpoint, balance?.outcome, balance?.error], ["balance", "unknown", "malformed_body"]);
});
