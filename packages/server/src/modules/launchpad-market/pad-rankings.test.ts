import assert from "node:assert/strict";
import test from "node:test";

import { hex } from "../../../../core/test/kit.ts";
import { boundedRankings, RANKING_REST_MS, rankingSlots } from "./pad-rankings.ts";

const coin = (name: string, rest = "") => `https://infra.test/v1/pads/coins/${hex(name)}${rest}`;

/** Reads that end when told to. */
function reader(limit: number) {
  let now = 0;
  const open: { url: string; end: (status: number) => void }[] = [];
  const fetch = boundedRankings((input) => new Promise<Response>((resolve, reject) => {
    open.push({ url: String(input), end: (status) => (status === 0 ? reject(new Error("timed out")) : resolve(new Response("{}", { status }))) });
  }), rankingSlots(limit), () => now);
  return { fetch, open, pass: (ms: number) => { now += ms; } };
}
const turn = () => new Promise((resolve) => setImmediate(resolve));

test("slow rankings take their own places and never those of other reads", async () => {
  const { fetch, open } = reader(2);
  const slow = [fetch(coin("a", "/traders?period=all&pad=blast")), fetch(coin("b", "/holders?sort=profit&pad=blast"))];
  await turn();
  assert.equal(open.length, 2);
  // A third waits a moment and is told to come back; it never reaches blast-infra.
  assert.equal((await fetch(coin("c", "/traders"))).status, 503);
  assert.equal(open.length, 2);
  // What reads one place alone goes on.
  const light = ["", "/trades?limit=200", `/trades?side=buy&trader=${hex("1")}`, "/trades?from=1&to=2", `/wallets/${hex("1")}`, "/holders?limit=100", "/holders?sort=value&offset=1000", "/candles?interval=1m"].map((rest) => fetch(coin("a", rest)));
  await turn();
  assert.equal(open.length, 2 + light.length);
  open.forEach(({ end }) => end(200));
  assert.deepEqual((await Promise.all([...slow, ...light])).map(({ status }) => status), Array(2 + light.length).fill(200));
  for (const [name, rest] of [["c", "/trades?label=whale"], ["d", "/holders?label=dev"]] as const) {
    const [taken, waiting] = [fetch(coin("e", "/traders")), fetch(coin("f", "/traders"))];
    await turn();
    const reached: number = open.length;
    assert.equal((await fetch(coin(name, rest))).status, 503, `${rest} takes a place`);
    assert.equal(open.length, reached);
    open.slice(-2).forEach(({ end }) => end(200));
    assert.deepEqual((await Promise.all([taken, waiting])).map(({ status }) => status), [200, 200], "a place is free again");
  }
});

test("the lists of some wallets count by what their body asks for", async () => {
  const { fetch, open } = reader(1);
  const ranking = fetch(coin("a", "/traders"));
  await turn();
  const post = (url: string, body: object) => fetch(url, { method: "POST", body: JSON.stringify({ pad: "blast", ...body }) });
  const wallets = (count: number) => Array.from({ length: count }, (_, n) => hex((n + 1).toString(16)));
  const trades = (asked: object, launches = ["b"]) => post("https://infra.test/v1/pads/trades", { launch_ids: launches.map((name) => hex(name)), ...asked });
  const light = [
    trades({ wallets: wallets(125), since: Array(125).fill(1), limit: 200, side: "buy" }), trades({ wallets: wallets(500), limit: 60 }, ["b", "c"]),
    post(coin("b", "/holders"), { wallets: wallets(500), sort: "profit" }),
  ];
  await turn();
  assert.equal(open.length, 1 + light.length);
  const whole = [
    trades({ wallets: wallets(1), min_usd: "100" }), trades({ wallets: wallets(1), label: "whale" }), trades({ wallets: wallets(126), limit: 200 }),
    post(coin("b", "/holders"), { wallets: wallets(1), trend: "buying" }), post(coin("b", "/traders"), { wallets: wallets(1) }),
  ];
  assert.deepEqual((await Promise.all(whole)).map(({ status }) => status), Array(whole.length).fill(503));
  assert.equal(open.length, 1 + light.length, "each waits for the one place");
  open.forEach(({ end }) => end(200));
  await Promise.all([ranking, ...light]);
});

test("one that waited while the coin's ranking failed rests too, for as long as blast-infra asks", async () => {
  let now = 0;
  const open: ((response: Response) => void)[] = [];
  const fetch = boundedRankings(() => new Promise<Response>((resolve) => { open.push(resolve); }), rankingSlots(1), () => now);
  const [first, second] = [fetch(coin("a", "/traders")), fetch(coin("a", "/traders?period=7d"))];
  await turn();
  open[0]!(new Response("{}", { status: 429, headers: { "retry-after": "10" } }));
  assert.deepEqual([(await first).status, (await second).status, open.length], [429, 503, 1]);
  now = 9_999;
  assert.equal((await fetch(coin("a", "/traders"))).status, 503);
  now = 10_000;
  const again = fetch(coin("a", "/traders"));
  await turn();
  open[1]!(new Response("{}"));
  assert.equal((await again).status, 200);
});

test("a coin whose ranking failed rests, and every other coin goes on", async () => {
  for (const failure of [0, 503]) {
    const { fetch, open, pass } = reader(1);
    const failed = fetch(coin("a", "/traders")).then(({ status }) => status, () => 0);
    await turn();
    open[0]!.end(failure);
    assert.equal(await failed, failure);
    assert.equal((await fetch(coin("a", "/traders?period=7d"))).status, 503);
    assert.equal(open.length, 1);
    const other = fetch(coin("b", "/traders"));
    await turn();
    open[1]!.end(404);
    assert.equal((await other).status, 404);
    pass(RANKING_REST_MS);
    const again = fetch(coin("a", "/traders"));
    await turn();
    open[2]!.end(200);
    assert.equal((await again).status, 200);
  }
});
