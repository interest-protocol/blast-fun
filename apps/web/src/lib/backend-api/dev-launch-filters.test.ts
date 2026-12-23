import assert from "node:assert/strict";
import { test } from "node:test";

import { Board } from "../../../e2e/stub/home-read.ts";
import { readDevLaunchFilters, readsLegacyDevBoard } from "./dev-launch-filters.ts";

const dev = () => true;
const origin = "https://dev.blast.test";
const shown = `${origin}/api/app/home?window=24h&dex_swaps=1&dex_sides=1&live_metrics=1`;
const plain = `${origin}/api/app/home?window=24h`;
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
  assert.deepEqual(calls, [input.url, shown, plain]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, s-maxage=10");
  assert.equal(response.headers.has("etag"), false);
  assert.deepEqual((await response.json()).columns, { ...board.columns, new: [keep] });
});

for (const column of ["new", "graduating", "graduated"] as const) {
  test(`Dev's Verified filter on ${column} keeps the coin with the check, in the lane its progress gives it`, async () => {
    const board = new Board().read("24h");
    const mark = (row: (typeof board.columns.new)[number], on: boolean) => Object.assign(row, { known_deployer: on, verified_team: on || undefined });
    for (const lane of Object.values(board.columns)) for (const row of lane) mark(row, false);
    const verified = mark(board.columns[column][0]!, true);
    // The legacy board lists a 44% curve under Bonding, and 20 fuller coins without the check come before it.
    if (column === "new") {
      const { new: fresh, graduating } = board.columns;
      const at = (row: (typeof fresh)[number], bps: number, n: number) => ({
        ...row, coin_type: `0x${(n + 1).toString(16).padStart(64, "0")}::c::C`, progress_bps: bps, curve: { ...row.curve!, progress_bps: bps },
      });
      verified.progress_bps = 4_474;
      verified.curve!.progress_bps = 4_474;
      const plainRow = mark(fresh[1]!, false);
      board.columns.new = Array.from({ length: 20 }, (_, n) => at(plainRow, 4_900, n));
      board.columns.graduating = [...graduating.slice(0, 5), verified];
    }
    const urls: string[] = [];
    const response = await readDevLaunchFilters(request(`window=24h&dex_swaps=1&live_metrics=1&${column}_verified=1`), async (incoming) => {
      urls.push(incoming.url);
      return incoming.url === plain ? Response.json(board) : rejected(`${column}_verified`);
    }, dev);
    assert.deepEqual(urls.slice(1), [shown, plain], "without a publisher the legacy board answers");
    const { columns } = await response.json();
    assert.deepEqual(columns[column].map((row: { coin_type: string }) => row.coin_type), [verified.coin_type]);
  });
}

test("Dev's age filter finds a barely filled launch that only the legacy board lists, and takes shared coins from the board on screen", async () => {
  const board = new Board().read("24h");
  const [young, both] = board.columns.new;
  Object.assign(young!, { launched_ms: board.clock_ms - 60_000, progress_bps: 0 });
  Object.assign(both!, { launched_ms: board.clock_ms - 60_000, progress_bps: 3_000 });
  const screen = structuredClone(board);
  screen.columns.new = screen.columns.new.filter((row) => row.coin_type !== young!.coin_type);
  both!.holders = 1;
  const read = (path: string) => (path === shown ? Response.json(screen) : path === plain ? Response.json(board) : rejected("new_age_minutes"));
  const input = request("window=24h&dex_swaps=1&live_metrics=1&new_age_minutes=5");
  const { columns } = await (await readDevLaunchFilters(input, async ({ url }) => read(url), dev)).json();
  const expected = screen.columns.new.find((row) => row.coin_type === both!.coin_type)!;
  assert.deepEqual(columns.new.map((row: { coin_type: string; holders: number }) => [row.coin_type, row.holders]),
    [[expected.coin_type, expected.holders], [young!.coin_type, young!.holders]]);

  // The published board lags: six minutes on the newer board's clock is past five minutes.
  young!.launched_ms = board.clock_ms - 6 * 60_000;
  screen.clock_ms = board.clock_ms - 2 * 60_000;
  const lagging = await (await readDevLaunchFilters(input, async ({ url }) => read(url), dev)).json();
  assert.deepEqual(lagging.columns.new.map((row: { coin_type: string }) => row.coin_type), [expected.coin_type]);

  const alone = await readDevLaunchFilters(input, async ({ url }) => {
    if (url === plain) throw new TypeError("network");
    return read(url);
  }, dev);
  assert.deepEqual((await alone.json()).columns.new.map((row: { coin_type: string }) => row.coin_type), [expected.coin_type]);
});

test("Dev relay preserves native results, invalid queries and production responses", async () => {
  const valid = request("window=24h&new_min_holders=2");
  const native = Response.json({ columns: { new: [] } });
  const unrelated = rejected("unexpected");
  const bad = rejected("new_min_holders");
  for (const [incoming, result, enabled] of [
    [valid, native, dev],
    [valid, unrelated, dev],
    [request("window=24h&dex_swaps=1"), rejected("dex_swaps"), dev],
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
