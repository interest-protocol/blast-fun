import assert from "node:assert/strict";
import test from "node:test";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { setPageReader } from "#web/components/social/page-reader.ts";
import { dropTakenBack, TRADER_PROFILES_QUERY, loadTradeDetails, loadTraderOfTrade, loadTraderProfiles } from "./trader-profiles.ts";
import { parseTraderProfilesRequest, traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
const trader = { address: `0x${"a".repeat(64)}`, timestampMs: 10 };
const key = traderProfileKey(trader);
test("profile reads accept exact keys, go with the reader's own session once that is known, and never cache", async (t) => {
  const client = createTestQueryClient(), sent: (string | null)[] = [];
  t.after(() => setPageReader(client, null));
  const request: typeof fetch = async (_url, init) => {
    assert.equal(init?.credentials, "same-origin"); assert.equal(init?.cache, "no-store");
    sent.push(new Headers(init?.headers).get("authorization"));
    return Response.json({ [key]: { callsign: "alice", avatarUrl: null } });
  };
  const named = { [key]: { callsign: "alice", avatarUrl: null } }, read = (signal = new AbortController().signal) => loadTraderProfiles([trader], signal, request);
  assert.deepEqual(await read(), named);
  // Fails if a name is asked for as a visitor's while who reads the page is not known yet: the answer would leave out their blocks.
  setPageReader(client, undefined);
  const early = read();
  await assert.rejects(read(AbortSignal.timeout(5)), { name: "TimeoutError" });
  assert.deepEqual(sent, [null]);
  setPageReader(client, "did:privy:me", async () => "token");
  assert.deepEqual(await early, named);
  assert.deepEqual(sent, [null, "Bearer token"]);
  setPageReader(client, "did:privy:me", async () => { throw new Error("no token"); });
  await assert.rejects(read(), "a session that cannot be shown is not a visitor's");
  assert.equal(sent.length, 2);
});
test("an answer of nobody takes the wallet's earlier named answers with it, and nobody else's", () => {
  const client = createTestQueryClient();
  const other = `0x${"b".repeat(64)}`, alice = { callsign: "alice", avatarUrl: null };
  const asks = [[trader.address, 5], [trader.address, 10], [trader.address, 20], [other, 5]] as const;
  const name = () => {
    for (const [address, timestampMs] of asks) {
      const at = traderProfileKey({ address, timestampMs });
      client.setQueryData([TRADER_PROFILES_QUERY, "trade", at], { [at]: alice });
    }
  };
  name();
  const left = () => client.getQueryCache().findAll({ queryKey: [TRADER_PROFILES_QUERY] }).map(({ queryKey }) => queryKey[2]);
  dropTakenBack(client, { [key]: alice });
  assert.equal(left().length, 4);
  const theirs = traderProfileKey({ address: other, timestampMs: 5 });
  dropTakenBack(client, { [traderProfileKey({ address: trader.address, timestampMs: 12 })]: null });
  assert.deepEqual(left(), [traderProfileKey({ address: trader.address, timestampMs: 20 }), theirs], "a later trade may still be theirs");
  client.clear();
  name();
  dropTakenBack(client, { [traderProfileKey({ address: trader.address, timestampMs: 10 })]: null });
  assert.deepEqual(left(), [theirs], "a name taken off its own trade was linked anew, nobody knows from when");
  client.clear();
});
// Fails if what one reader was told comes to the next: it was on its way when they changed, or when the server refused them.
test("an answer that was on its way when the reader changed, or was refused, is nobody's", async t => {
  const client = createTestQueryClient(), named = { [key]: { callsign: "alice", avatarUrl: null, sharesPortfolio: true } };
  t.after(() => setPageReader(client, null));
  const read = (request: typeof fetch) => loadTraderProfiles([trader], new AbortController().signal, request);
  const late = () => {
    const { promise, resolve } = Promise.withResolvers<Response>(), sent = Promise.withResolvers<void>();
    return { sent: sent.promise, land: () => resolve(Response.json(named)), answer: read(async () => { sent.resolve(); return promise; }) };
  };
  for (const change of [
    () => setPageReader(client, "did:privy:other", async () => "other"),
    () => setPageReader(client, undefined),
    async () => { await assert.rejects(read(async () => Response.json({ error: { code: "unauthorized", message: "" } }, { status: 401 }))); },
  ]) {
    setPageReader(client, "did:privy:one", async () => "one");
    const asked = late();
    await asked.sent;
    await change();
    asked.land();
    await assert.rejects(asked.answer, /Another reader/);
  }
  setPageReader(client, "did:privy:other", async () => "other");
  assert.deepEqual(await read(async () => Response.json(named)), named, "the next answer is the new reader's own");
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

test("a curve trade is asked for by its position, once more when the server is behind on it, and only then by its wallet", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000_000 });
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
  /** Lets the answers land, then moves the clock. */
  const pass = async (ms: number) => { await new Promise(setImmediate); t.mock.timers.tick(ms); await new Promise(setImmediate); };
  const late = loadTraderOfTrade({ ...row, kind: "curve_sell" });
  await pass(3_000);
  assert.deepEqual(asked.splice(0), [own], "a server some seconds behind is given time");
  known = true;
  await pass(1_000);
  assert.deepEqual(await late, { [key]: alice });
  assert.deepEqual(asked.splice(0), [own], "it has the trade now, and every tab shares the answer");
  known = false;
  const missing = loadTraderOfTrade({ ...row, kind: "curve_sell" });
  await pass(4_000);
  await pass(1);
  assert.deepEqual(await missing, { [key]: alice });
  assert.deepEqual(asked.splice(0), [own, own, shared]);
  for (const trade of [{ ...row, kind: "venue_buy" }, { ...row, kind: "curve_buy", position: "12:1:0:99999999999" }] as const) {
    const answer = loadTraderOfTrade(trade);
    await pass(1);
    await answer;
  }
  assert.deepEqual(asked, [shared, shared], "a pool's swap has no row to find, nor has a position the server refuses");
});

test("a pool's swaps that have just become a minute old wait for each other, so a busy pool sends one read for four", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000_000 });
  const reads: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const traders = parseTraderProfilesRequest(new URL(input, "https://blast.fun"), Date.now())!;
    reads.push(traders.length);
    return Response.json(Object.fromEntries(traders.map((one) => [traderProfileKey(one), null])));
  });
  const tick = async (ms: number) => { t.mock.timers.tick(ms); await new Promise(setImmediate); };
  const answers: Promise<unknown>[] = [];
  const ask = (timestampMs: number) => answers.push(loadTraderOfTrade({ actor: trader.address, timestampMs, position: `${timestampMs}:0:0:0`, kind: "venue_buy" }));
  for (let second = 0; second < 8; second++) {
    ask(Date.now() - 60_000);
    await tick(1_000);
  }
  assert.deepEqual(reads, [4, 4], "a swap a second");
  ask(Date.now() - 60_000);
  await tick(5_000);
  assert.deepEqual(reads, [4, 4, 1], "the last one does not wait for ever");
  ask(Date.now() - 3_600_000);
  await tick(1);
  assert.deepEqual(reads, [4, 4, 1, 1], "an old trade a person scrolls to is asked for at once");
  for (let swap = 0; swap < 3; swap++) {
    ask(Date.now() - 60_000);
    await tick(2_500);
  }
  assert.deepEqual(reads, [4, 4, 1, 1, 2], "the 4 s count from the first swap that waits: another one does not start them again");
  await tick(4_000);
  await Promise.all(answers);
});
