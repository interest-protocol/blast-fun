import assert from "node:assert/strict";
import { test } from "node:test";

import { Board } from "../../../e2e/stub/home-read.ts";
import { readDevLaunchFilters, readsLegacyDevBoard } from "./dev-launch-filters.ts";

const dev = () => true;
const origin = "https://dev.blast.test";
const request = (query: string) => new Request(`${origin}/api/app/home?${query}`);

function rejected(parameter: string) {
  return Response.json({ error: { code: "invalid_parameter", parameter } }, { status: 400 });
}

test("Dev narrows New against the server's published board when the upstream lacks filters", async () => {
  const board = new Board().read("24h");
  const keep = board.columns.new[0]!;
  keep.market_cap_usd = "100000.00";
  keep.holders = 50;
  keep.launched_ms = board.clock_ms;
  for (const row of board.columns.new.slice(1)) row.holders = 1;
  const input = request("window=24h&dex_swaps=1&live_metrics=1&new_min_cap=50000&new_min_holders=50&new_age_minutes=5");
  input.headers.set("if-none-match", '"hinges-on-a-different-representation"');
  const calls: string[] = [];
  const response = await readDevLaunchFilters(input, async (incoming) => {
    calls.push(incoming.url);
    if (calls.length === 1) return rejected("dex_swaps");
    assert.equal(incoming.headers.has("if-none-match"), false);
    return Response.json(board, { headers: { "cache-control": "public, s-maxage=10", etag: '"original-board"' } });
  }, dev);
  assert.deepEqual(calls, [input.url, `${origin}/api/app/home?window=24h`]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, s-maxage=10");
  assert.equal(response.headers.has("etag"), false);
  assert.deepEqual((await response.json()).columns, { ...board.columns, new: [keep] });
});

test("Dev relay preserves native results, invalid queries and production responses", async () => {
  const valid = request("window=24h&new_min_holders=2");
  const native = Response.json({ columns: { new: [] } });
  const unrelated = rejected("unexpected");
  const bad = rejected("new_min_holders");
  for (const [incoming, result, enabled] of [
    [valid, native, dev],
    [valid, unrelated, dev],
    [request("window=24h&new_min_holders=2&new_min_holders=3"), bad, dev],
    [request("window=24h&new_min_holders=2&unexpected=1"), unrelated, dev],
    [valid, bad, () => false],
  ] as const) {
    let calls = 0;
    const response = await readDevLaunchFilters(incoming, async () => {
      calls++;
      return result;
    }, enabled);
    assert.equal(calls, 1);
    assert.equal(response, result);
  }
});

test("the canonical Dev default board reaches the upstream once without unsupported metrics flags", async () => {
  const preferred = request("window=24h&dex_swaps=1&dex_sides=1&live_metrics=1");
  const plain = `${origin}/api/app/home?window=24h`;
  const urls: string[] = [];
  const board = new Board().read("24h");
  const relay = async (incoming: Request) => {
    urls.push(incoming.url);
    return incoming.url === plain ? Response.json(board) : rejected("dex_swaps");
  };

  const response = await readDevLaunchFilters(preferred, relay, dev, true);
  assert.deepEqual(urls.splice(0), [plain]);
  assert.deepEqual(await response.json(), board);

  assert.equal((await readDevLaunchFilters(preferred, relay, () => false, false)).status, 400);
  assert.deepEqual(urls.splice(0), [preferred.url]);

  const filtered = request("window=24h&dex_swaps=1&new_min_holders=2");
  await readDevLaunchFilters(filtered, relay, dev, true);
  assert.deepEqual(urls, [filtered.url, plain], "custom filters still use their existing compatibility path");
});

test("Dev rewrites the board to the legacy URL only without the publisher relay, so browser refreshes reach the publisher", () => {
  const publisher = { origin: "https://dev-api.blast.test", secret: "s", namespace: "n", legacyFallback: true };
  assert.equal(readsLegacyDevBoard({ legacyDevHomeBoard: true, relay: { devHomeBoard: publisher } }), false);
  assert.equal(readsLegacyDevBoard({ legacyDevHomeBoard: true, relay: {} }), true);
  assert.equal(readsLegacyDevBoard({ legacyDevHomeBoard: false, relay: { devHomeBoard: publisher } }), false);
});
