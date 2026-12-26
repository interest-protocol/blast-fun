import assert from "node:assert/strict";
import test from "node:test";
import { mapSearch, NO_FILTER, WHOLE_MAP, type MapView } from "#web/components/blast-ui/blocks/coin/map-view.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { createMapLocation } from "./map-location.ts";

installTestDom();
const wallet: MapView = { target: { kind: "wallet", address: "0x" + "5".padStart(64, "0") }, filter: { ...NO_FILTER, flow: "in" } };
const go = (search: string, state: unknown = null) => window.history.replaceState(state, "", "/coin/x" + search);

test("the address names what is open, keeps everything else in it, and is never read back as a new arrival", () => {
  go("?ref=abc" + mapSearch("", wallet).replace("?", "&"), { __NA: true, kept: 1 });
  const place = createMapLocation();
  let changes = 0;
  const stop = place.subscribe(() => changes++);
  assert.deepEqual([place.snapshot().view, place.snapshot().link, changes], [wallet, true, 1]);
  const pop = () => window.dispatchEvent(new window.PopStateEvent("popstate"));
  place.show(WHOLE_MAP);
  pop();
  assert.equal(changes, 1, "its own change is no arrival");
  assert.match(window.location.search, /^\?ref=abc&map=/);
  assert.equal(window.history.state.kept, 1);
  assert.equal("__NA" in window.history.state, false, "the router reads the new address as its own");
  // Another tab in front: the address stops naming the map, and names it again on the way back.
  place.front(false);
  assert.equal(window.location.search, "?ref=abc");
  place.front(true);
  assert.match(window.location.search, /map=/);
  const mine = window.location.search, state = window.history.state;
  place.show(null);
  assert.equal(window.location.search, "?ref=abc");
  // Back to an entry whose map this reader opened: it opens again, without a jump to it.
  go(mine, state);
  pop();
  assert.deepEqual([changes, place.snapshot().view, place.snapshot().link], [2, WHOLE_MAP, false]);
  go("?ref=abc");
  pop();
  assert.deepEqual([changes, place.snapshot().view], [3, null]);
  stop();
});

test("Back to a page without the map closes one the reader opened, and another coin's address is left alone", () => {
  const pop = () => window.dispatchEvent(new window.PopStateEvent("popstate"));
  go("");
  const place = createMapLocation();
  let changes = 0;
  const stop = place.subscribe(() => changes++);
  place.show(WHOLE_MAP);
  assert.equal(window.location.search, "?map=all");
  go("");
  pop();
  assert.deepEqual([changes, place.snapshot().view], [1, null]);
  // Back to another coin changes the address while this page is still mounted: it neither reads it nor writes to it.
  window.history.replaceState(null, "", "/coin/y" + mapSearch("", wallet));
  pop();
  assert.deepEqual([changes, place.snapshot().view], [1, null]);
  place.front(false);
  place.show(WHOLE_MAP);
  assert.equal(window.location.search, mapSearch("", wallet));
  stop();
  const next = createMapLocation();
  next.subscribe(() => {})();
  assert.deepEqual(next.snapshot().view, wallet, "its own page opens it");
});

test("a page with no map in its address never writes to it until a map opens", () => {
  go("?tab=trades");
  const place = createMapLocation();
  const stop = place.subscribe(() => assert.fail("nothing arrived"));
  place.front(false);
  place.front(true);
  place.show(null);
  assert.equal(window.location.search, "?tab=trades");
  stop();
});

test("a shared map opens its tab on a page that starts on Trades, and List takes it out of the address", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { CoinTradingActivity } = await import("./CoinPageParts.tsx");
  const client = createTestQueryClient();
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const jumps = t.mock.fn();
  t.mock.method(HTMLElement.prototype, "scrollIntoView", jumps);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  // As on the coin's page: the tab of this visit was Trades, and the address asks for the map.
  go(mapSearch("?ref=abc", wallet), { blastListContent: { "coin-activity:x": "trades" } });
  const coinType = "0x9::froggy::FROGGY";
  const visit = { current: null };
  const page = () => withQueryClient(client, <CoinTradingActivity coin defaultTab="trades" trades="Trades list" holders="Holders list" visitKey="coin-activity:x" visit={visit}
    holderMap={{ coinType, expected: null, units: { symbol: "FROGGY", decimals: 6 }, dev: null }} />);
  await act(async () => root.render(page()));
  const tab = (name: string) => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(item => item.textContent!.startsWith(name))!;
  const view = (name: string) => [...host.querySelectorAll<HTMLElement>('[aria-label="Holders view"] *')].find(item => item.textContent === name && item.closest("button, [role=radio]"))!;
  await waitFor(() => host.querySelector("[data-holders-map]"), "the map");
  await act(async () => root.render(page()));
  assert.equal(tab("Holders").getAttribute("aria-selected"), "true");
  assert.equal(jumps.mock.callCount(), 1);
  await act(async () => tab("Trades").click());
  assert.equal(window.location.search, "?ref=abc");
  await act(async () => tab("Holders").click());
  assert.equal(window.location.search, mapSearch("?ref=abc", wallet));
  await act(async () => (view("List").closest("button, [role=radio]") as HTMLElement).click());
  assert.equal(host.querySelector("[data-holders-map]"), null);
  assert.equal(window.location.search, "?ref=abc");
  assert.equal(jumps.mock.callCount(), 1);
});
