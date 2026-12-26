import assert from "node:assert/strict";
import test from "node:test";

import { tabMarketStream } from "#web/components/launchpad/market-stream-hub.ts";
import { installLiveSocket, LIVE_TICKET_PATH, liveTicket } from "../../../test/fixtures/lib/live-socket.testing.ts";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { finishHomeStart, startHomeMarket } from "./home-start.ts";

installTestDom();
const hello = {
  type: "hello", set: true, home_lanes: true, home_lane_metrics: true,
  provenance: { network: "mainnet", deployment_fingerprint: "ab".repeat(32), checkpoint: 1, timestamp_ms: 100, observed_ms: 110, lag_ms: 10 },
};

function fixture() {
  const mock = installLiveSocket();
  const original = globalThis.fetch;
  let tickets = 0;
  globalThis.fetch = async (path, init) => {
    assert.equal(path, LIVE_TICKET_PATH);
    assert.equal(init?.method, "POST");
    tickets++;
    return liveTicket();
  };
  history.replaceState(null, "", "/");
  document.body.innerHTML = '<div data-start-lane="graduating"></div>';
  return {
    sockets: mock.sockets, tickets: () => tickets,
    restore() {
      finishHomeStart();
      mock.restore();
      globalThis.fetch = original;
      document.body.replaceChildren();
    },
  };
}

test("the first ticket starts before hydration and the mounted lane adopts a quiet baseline on the same socket", async t => {
  const f = fixture();
  t.after(f.restore);
  const match = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...match(query), matches: query === "(max-width: 760px)" }));
  startHomeMarket();
  assert.equal(f.tickets(), 1);
  startHomeMarket();
  const socket = await waitFor(() => f.sockets[0], "early market socket", 2_000);
  socket.emit("hint", hello);
  const sent = socket.sets().at(-1)!;
  assert.deepEqual(Reflect.get(sent, "home_lanes"), ["new", "graduating"]);
  socket.emit("set", { seq: sent.seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_lanes: ["new", "graduating"] } });
  socket.emit("home_lane", { lane: "graduating", seq: 1, part: [0, 1], add: [], order: { "5m": [], "1h": [], "6h": [], "24h": [] } });
  const updates: [number, boolean][] = [];
  const sub = tabMarketStream()!.subscribe({
    pools: [], expected: null, homeLanes: ["new", "graduating"],
    listener: { state: () => {}, homeLane: (_, view, _dated, delta) => updates.push([view.seq, delta]) },
  });
  finishHomeStart();
  await Promise.resolve();
  socket.emit("home_lane", { lane: "graduating", seq: 2, stat: [] });
  assert.deepEqual(updates, [[1, false], [2, true]]);
  assert.equal(socket.sets().length, 1);
  assert.equal(f.sockets.length, 1);
  assert.equal(f.tickets(), 1);
  sub.stop();
});

test("desktop joins all three lanes and releases them if the document leaves before mount", async t => {
  const f = fixture();
  t.after(f.restore);
  startHomeMarket();
  const socket = await waitFor(() => f.sockets[0], "desktop market socket", 2_000);
  socket.emit("hint", hello);
  const sent = socket.sets()[0]!;
  const lanes = ["new", "graduating", "graduated"];
  assert.deepEqual(Reflect.get(sent, "home_lanes"), lanes);
  socket.emit("set", { seq: sent.seq, ok: true, held: { pools: [], price_coins: [], presale: null, home_lanes: lanes } });
  window.dispatchEvent(new Event("pagehide"));
  await Promise.resolve();
  assert.deepEqual(Reflect.get(socket.sets().at(-1)!, "home_lanes"), []);
  assert.equal(f.tickets(), 1);
});

test("no speculative connection for an unrelated route, a hidden tab or a document without public Launches", async t => {
  const f = fixture();
  t.after(f.restore);
  history.replaceState(null, "", "/launch");
  startHomeMarket();
  history.replaceState(null, "", "/");
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  try { startHomeMarket(); } finally { Reflect.deleteProperty(document, "hidden"); }
  document.body.replaceChildren();
  startHomeMarket();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.tickets(), 0);
  assert.equal(f.sockets.length, 0);
});

test("a suspended document cannot open the socket when its deferred import finally runs", async t => {
  const f = fixture();
  t.after(f.restore);
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  startHomeMarket();
  now += 11_000;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.sockets.length, 0);
});
