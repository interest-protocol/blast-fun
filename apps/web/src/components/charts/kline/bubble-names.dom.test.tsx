import assert from "node:assert/strict";
import test from "node:test";
import type { Chart } from "klinecharts";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { installNoopCanvas, installTestDom } from "#web/test/fixtures/social/test-dom.ts";
import type { Person } from "./people-bubbles.ts";

installNoopCanvas(installTestDom());
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PeopleBubbles } = await import("./PeopleBubbles.tsx");
const { barPeople } = await import("./people-bubbles.ts");
const { TRADER_PROFILES_QUERY } = await import("#web/components/launchpad/activity/trader-profiles.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");

const NOW = Date.UTC(2026, 11, 31), wallet = `0x${"a".repeat(64)}`;
const bar = { timestamp: NOW - 600_000, open: 1, high: 2, low: 1, close: 2, volume: 1 };
const people: readonly Person[] = barPeople([{ id: "1", address: wallet, timestampMs: NOW - 590_000, side: "buy", usd: 40, labels: [] }], [bar], new Set(), undefined, "1m");

const PRICE = { textSize: 11, textWeight: 500, textFamily: "sans" };
/** As much of the chart as a mark's place is read from. */
const chart = {
  current: {
    getSize: () => ({ width: 600, height: 300, left: 0, top: 0, right: 600, bottom: 300 }), getDom: () => null, getBarSpace: () => ({ bar: 8, halfBar: 4, gapBar: 6, halfGapBar: 3 }),
    getVisibleRange: () => ({ from: 0, to: 1, realFrom: 0, realTo: 1 }), getDataList: () => [bar],
    convertToPixel: (points: readonly { value: number }[]) => points.map(({ value }) => ({ x: 300, y: 300 - value * 100 })),
    subscribeAction() {}, unsubscribeAction() {}, getStyles: () => ({ candle: { priceMark: { high: PRICE, low: PRICE } } }),
    getSymbol: () => null, getThousandsSeparator: () => ({ format: String }), getDecimalFold: () => ({ format: String }),
  } as unknown as Chart,
};
const never = () => () => {}, still = () => null;

// Fails if a bubble keeps a name nobody confirmed for six minutes, or lets one go that the server still gives.
test("a bubble's name is asked for again while it shows, goes when the server takes it back, and goes when nobody says so for six minutes", async t => {
  const server = { name: "maya" as string | null, down: false, asked: 0 };
  const before = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname !== TRADER_PROFILES_PATH) return new Response(null, { status: 404 });
    server.asked += 1;
    if (server.down) return new Response(null, { status: 503 });
    const traders = JSON.parse(url.searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    return Response.json(Object.fromEntries(traders.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, server.name && { callsign: server.name, avatarUrl: null }])));
  };
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: NOW });
  const client = createTestQueryClient(), host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); globalThis.fetch = before; });
  const wait = async (seconds: number) => {
    for (let at = 0; at < seconds; at += 1) await act(async () => { t.mock.timers.tick(1_000); await new Promise(setImmediate); });
  };
  const named = () => host.querySelector("[data-traders]")?.getAttribute("aria-label")?.includes("maya");

  await act(async () => root.render(withQueryClient(client, <PeopleBubbles chart={chart} people={people} allVenues={false} subscribePriceRange={never} arriving={still} />)));
  await wait(5);
  assert.deepEqual([named(), server.asked], [true, 1]);
  await wait(270);
  assert.equal(server.asked, 1, "one question holds for more than four minutes");
  await wait(20);
  assert.deepEqual([named(), server.asked], [true, 2], "asked again before the name ends");

  server.down = true;
  await wait(330);
  assert.equal(named(), true, "a failed question is no answer");
  await wait(20);
  assert.equal(named(), false, "nobody has said so for six minutes");
  server.down = false;
  await wait(70);
  assert.equal(named(), true, "and back with the next answer");

  const list = [TRADER_PROFILES_QUERY, "a list"];
  client.setQueryDefaults(list, { gcTime: Infinity });
  client.setQueryData(list, { [`${wallet}:${people[0]!.trades[0]!.timestampMs}`]: { callsign: "maya", avatarUrl: null } });
  server.name = null;
  await wait(300);
  assert.equal(named(), false, "the trader took the name back");

  // Another list still has its older answer with the name, and asks again: a read that starts or fails is no answer.
  server.down = true;
  await act(async () => { await client.fetchQuery({ queryKey: list, queryFn: () => Promise.reject(new Error("down")) }).catch(() => {}); });
  await wait(2);
  assert.equal(named(), false, "an old answer does not bring the name back");
});
