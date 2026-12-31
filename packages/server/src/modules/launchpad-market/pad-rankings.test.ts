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
  const light = ["", "/trades?limit=200", `/trades?side=buy&trader=${hex("1")}`, `/wallets/${hex("1")}`, "/holders?limit=100", "/candles?interval=1m"].map((rest) => fetch(coin("a", rest)));
  await turn();
  assert.equal(open.length, 2 + light.length);
  open.forEach(({ end }) => end(200));
  assert.deepEqual((await Promise.all([...slow, ...light])).map(({ status }) => status), Array(2 + light.length).fill(200));
  const next = fetch(coin("c", "/trades?label=whale"));
  await turn();
  open.at(-1)!.end(200);
  assert.equal((await next).status, 200, "a place is free again");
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
