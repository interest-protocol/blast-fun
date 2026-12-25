import assert from "node:assert/strict";
import test from "node:test";
import { loadTradeDetails, loadTraderOfTrade, loadTraderProfiles } from "./trader-profiles.ts";
import { parseTraderProfilesRequest, traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
const trader = { address: `0x${"a".repeat(64)}`, timestampMs: 10 };
const key = traderProfileKey(trader);
test("profile reads accept exact keys, omit credentials and never cache", async () => {
  const request: typeof fetch = async (_url, init) => {
    assert.equal(init?.credentials, "omit"); assert.equal(init?.cache, "no-store");
    return Response.json({ [key]: { callsign: "alice", avatarUrl: null } });
  };
  assert.deepEqual(await loadTraderProfiles([trader], new AbortController().signal, request), { [key]: { callsign: "alice", avatarUrl: null } });
});
test("profile errors and invalid or mismatched responses reject for neutral fallback", async () => {
  for (const response of [new Response(null, { status: 503 }), Response.json({}), Response.json({ [key]: { callsign: "!", avatarUrl: null } }), Response.json({ wrong: null })]) {
    await assert.rejects(loadTraderProfiles([trader], new AbortController().signal, async () => response));
  }
});

test("two fills at the same instant share identity but use their own event cursor, even when unnamed", async () => {
  const first = { ...trader, position: "12:1:0:0" };
  const second = { ...trader, position: "12:1:1:0" };
  const gain = { costAtoms: "100", proceedsAtoms: "300" };
  const loss = { costAtoms: "100", proceedsAtoms: "70" };
  const details = { profiles: { [key]: null }, sellReturns: { [first.position]: gain, [second.position]: loss } };
  const signal = new AbortController().signal;
  assert.deepEqual(await loadTradeDetails([first, second], signal, async () => Response.json(details)), details);
  await assert.rejects(loadTradeDetails([first], signal, async () => Response.json(details)), /Unexpected sell return/);
});

test("a server that rejects the cursor still supplies the identity, without a return", async () => {
  const requests: unknown[] = [];
  const sell = { ...trader, position: "10:2:0:0" };
  const profiles = { [key]: { callsign: "alice", avatarUrl: null } };
  const request: typeof fetch = async (input) => {
    requests.push(JSON.parse(new URL(String(input), "https://blast.fun").searchParams.get("traders")!));
    return requests.length === 1 ? new Response(null, { status: 400 }) : Response.json(profiles);
  };
  assert.deepEqual(await loadTradeDetails([sell], new AbortController().signal, request), { profiles, sellReturns: {} });
  assert.deepEqual(requests, [[sell], [trader]]);
});

test("a curve trade is asked for by its position, and by its wallet while the server has no row for it", async (t) => {
  const alice = { callsign: "alice", avatarUrl: null };
  const asked: string[] = [];
  let known = true;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "https://blast.fun");
    asked.push(url.pathname);
    if (url.pathname.includes("/trade/")) return known ? Response.json(alice) : new Response(null, { status: 404 });
    return Response.json({ [key]: alice });
  });
  const row = { actor: trader.address, timestampMs: trader.timestampMs, position: "12:1:0:0" };
  const own = "/api/social/home/trade/12:1:0:0/trader", shared = "/api/social/home/trader-profiles";
  assert.deepEqual(await loadTraderOfTrade({ ...row, kind: "curve_buy" }), { [key]: alice });
  assert.deepEqual(asked.splice(0), [own], "one address for every tab, with no wallet in it");
  known = false;
  assert.deepEqual(await loadTraderOfTrade({ ...row, kind: "curve_sell" }), { [key]: alice });
  assert.deepEqual(asked.splice(0), [own, shared]);
  await loadTraderOfTrade({ ...row, kind: "venue_buy" });
  await loadTraderOfTrade({ ...row, kind: "curve_buy", position: "12:1:0:99999999999" });
  assert.deepEqual(asked, [shared, shared], "a pool's swap has no row to find, nor has a position the server refuses");
});

test("a pool's fresh swaps wait for each other, so a busy pool sends one read for four", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000_000 });
  const reads: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const traders = parseTraderProfilesRequest(new URL(input, "https://blast.fun"), Date.now())!;
    reads.push(traders.length);
    return Response.json(Object.fromEntries(traders.map((one) => [traderProfileKey(one), null])));
  });
  const answers: Promise<unknown>[] = [];
  const ask = (timestampMs: number) => answers.push(loadTraderOfTrade({ actor: trader.address, timestampMs, position: `${timestampMs}:0:0:0`, kind: "venue_buy" }));
  for (let second = 0; second < 8; second++) {
    ask(Date.now());
    t.mock.timers.tick(1_000);
  }
  assert.deepEqual(reads, [4, 4], "a swap a second");
  ask(Date.now());
  t.mock.timers.tick(5_000);
  assert.deepEqual(reads, [4, 4, 1], "the last one does not wait for ever");
  ask(Date.now() - 3_600_000);
  t.mock.timers.tick(1);
  assert.deepEqual(reads, [4, 4, 1, 1], "an old trade a person scrolls to is asked for at once");
  await Promise.all(answers);
});
