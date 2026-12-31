import assert from "node:assert/strict";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import test from "node:test";
import type { ComponentProps } from "react";

import { QueryClient, useQuery } from "@tanstack/react-query";

import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { renderToStaticMarkup } from "react-dom/server";

import type { BuyModeFaceHandle } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { BuyModeFaces } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { APP_HOME_DEFAULT_PREFS, liveFigures, type AppHomePrefs } from "../app-home-model.ts";
import { paidCoins } from "../paid-places.ts";
import { hasCurrentHomeLane, useHomeTradeHistory } from "../use-home-board.ts";
import { useHomeController } from "../use-home-controller.ts";
import { LaunchesPanel } from "./DesktopHomeLists.tsx";

const mascot = /src="\/blast-ui\/launches\/blast-girl-dance\.png"/;
const emptyBoard = { new: [], graduating: [], graduated: [] };
const noop = () => {};
const CAT = {
  presale_id: null, launch_id: "0xlaunch", coin_type: "0xa::c::C", symbol: "CAT", name: "Cat", decimals: 9, icon_url: null, lifecycle: "live", tradable: true,
  quote: { symbol: "SUI", type: "0x2::sui::SUI" }, curve: { lifecycle: "live", progress_bps: 5_000, quote_remaining: "1" }, progress_bps: 5_000,
  price_usd: "0.00002", spark: [], links: {}, live_inputs: {}, activity: { window: "24h", scope: "pool", bought: [], sold: [], committed: [], events: 7 },
} as unknown as AppHome["columns"]["new"][number];

function DesktopGrid({ pending = false, failed = false, prefs = APP_HOME_DEFAULT_PREFS, coins = [], paid = [], paidUntil = 0, nowMs = 0, buyMode = null, view = "grid" }: Readonly<{
  pending?: boolean; failed?: boolean; prefs?: AppHomePrefs; coins?: AppHome["columns"]["new"]; buyMode?: string | null; view?: "grid" | "list";
  paid?: AppHome["columns"]["new"]; paidUntil?: number; nowMs?: number;
}>) {
  const board = { ...emptyBoard, new: coins };
  const home = useHomeController(prefs, noop);
  const read = useQuery({
    queryKey: ["fixture"], queryFn: () => new Promise<AppHome>(() => {}),
    initialData: pending ? undefined : { window: "24h", clock_ms: 0, columns: board, as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } },
  }, new QueryClient());
  return <LaunchesPanel latest={null} portfolio={{} as ComponentProps<typeof LaunchesPanel>["portfolio"]} signIn={noop} streaming={false}
    personal={{ held: false, heldOf: undefined, followed: false, reason: null, members: null, readIds: new Set(), clear: noop, controls: <></>, key: "", notice: failed ? <>Positions unavailable</> : null, waiting: false, failed, active: failed, filter: (lanes) => lanes }}
    balances={null}
    buyMode={buyMode}
    board={pending ? null : board}
    figuresOf={(row) => liveFigures(row)}
    home={home}
    live={{
      arrivals: { seq: 0, items: [] },
      curves: new Map(),
      health: "live",
      poolReady: false,
      limited: false,
      livePools: new Set<string>(),
      trackedPools: "",
      launches: [],
      setPools: noop,
      stats: new Map(),
      trails: new Map(),
    }}
    nowMs={nowMs}
    onMore={noop}
    paid={{ coins: paidCoins(paid, new Map(), nowMs), until: new Map(paid.map((coin) => [coin.coin_type, paidUntil])), clockMs: nowMs }}
    pops={new Map()}
    presses={0}
    quickSell={() => ({ held: true, onSell: noop })}
    read={read}
    staleLaneBoard={false}
    stats={new Map()}
    tap={noop}
    tradeHistory={useHomeTradeHistory()}
    trading
    view={view}
  />;
}

test("an empty desktop Launches grid uses one quiet lane message", () => {
  const html = renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid /></PresetPrefsProvider>);
  assert.doesNotMatch(html, mascot);
  assert.match(html, /data-empty-state.*?<svg/);
  assert.match(html, /No new launches/);
  assert.doesNotMatch(renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid pending /></PresetPrefsProvider>), mascot);
});

// Fails if anything besides rows stands in an empty column: it would then say nothing at all.
test("in the list every empty column says so, beside one with coins", () => {
  const html = renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid coins={[CAT]} view="list" /></PresetPrefsProvider>);
  for (const words of [/No bonding coins/, /No graduated coins/]) assert.match(html, words);
  assert.doesNotMatch(html, /No new launches/);
});

test("a failed personal filter never claims the lane is empty", () => {
  const html = renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid failed /></PresetPrefsProvider>);
  assert.match(html, /Positions unavailable/);
  assert.doesNotMatch(html, mascot);
  assert.doesNotMatch(html, /No match/);
});

test("a remembered lane is the server's first frame: the desktop grid and the phone pager", () => {
  const html = renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid prefs={{ ...APP_HOME_DEFAULT_PREFS, view: "grid", lane: "graduated" }} /></PresetPrefsProvider>);
  assert.match(html, /No graduated coins/);
  assert.doesNotMatch(html, /No new launches/);
  assert.match(html, /aria-label="Lane" data-i="2"/, "the lane control's thumb sits on Graduated");
  assert.match(html, /role="radio" aria-checked="true"[^>]*>Graduated</);

  const pages = ["New", "Bonding", "Graduated"].map((label) => ({ key: label, label, rows: label }));
  const phone = renderToStaticMarkup(<PhoneListCard heading="Launches" page={2} pages={pages} view="grid" />);
  assert.match(phone, /class="ln-pg nosb [^"]+" data-start="2"/, "the pager is shifted to its page before any script runs");
  assert.doesNotMatch(phone, /style=/, "no inline style: the CSP drops it from server HTML");
  assert.doesNotMatch(renderToStaticMarkup(<PhoneListCard heading="Launches" page={0} pages={pages} view="grid" />), /data-start/, "the first lane needs no shift");
});

test("the settled phone list and grid show a compact icon inside its swipeable lane", () => {
  const pages = [
    { key: "new", label: "New", rows: null },
    { key: "graduating", label: "Bonding", rows: null, empty: <HomeEmpty title="No bonding coins" /> },
  ];
  const props = { heading: "Launches", pages, page: 1 };
  const html = renderToStaticMarkup(<PhoneListCard {...props} view="grid" />);
  assert.doesNotMatch(html, mascot);
  assert.match(html, /data-empty-state.*?<svg/);
  assert.match(html, /No bonding coins/);
  assert.match(html, /class="ln-pg nosb[^"]*".*aria-label="Bonding"[^>]+role="tabpanel"><div[^>]+role="status"><span[^>]*><svg/);
  assert.match(renderToStaticMarkup(<PhoneListCard {...props} view="list" />), /No bonding coins/);
  assert.doesNotMatch(renderToStaticMarkup(<PhoneListCard {...props} page={0} view="list" />), /No bonding coins/);
  assert.doesNotMatch(renderToStaticMarkup(<PhoneListCard {...props} loading view="grid" />), /No bonding coins/);
});

test("the phone's loading rows and Retry stand inside the lane, so a swipe on them or under them changes it", () => {
  const pages = ["New", "Bonding"].map((label) => ({ key: label, label, rows: null }));
  const html = renderToStaticMarkup(<PhoneListCard heading="Launches" loading more={<button>Retry</button>} page={1} pages={pages} view="list" />);
  const { document } = installTestDom();
  document.body.innerHTML = html;
  const lane = document.querySelector('.ln-pg > [aria-label="Bonding"]')!;
  assert.ok(lane.querySelector('[aria-label="Loading more coins"]'));
  assert.ok(lane.querySelector("button"));
  assert.equal(html.match(/<button>/g)!.length, 1, "Retry stands once, in the shown lane");
});

test("a failed refresh needs a live result for the selected lane", () => {
  const failed = { isError: true, isPending: false, isPlaceholderData: false };
  const live = {
    views: { graduating: { coins: new Map(), order: { "5m": [], "1h": [], "6h": [], "24h": [] }, seq: 1 } },
    trails: new Map(),
    arrivals: { seq: 0, items: [] },
    laneless: false,
    laneReady: true,
    legacyMetrics: false,
  };

  assert.equal(hasCurrentHomeLane(failed, { ...live, health: "live" }, "graduating"), true);
  assert.equal(hasCurrentHomeLane(failed, { ...live, health: "live", laneReady: false }, "graduating"), false);
  assert.equal(hasCurrentHomeLane(failed, { ...live, health: "live" }, "new"), false);
  assert.equal(hasCurrentHomeLane(failed, { ...live, health: "stale" }, "graduating"), false);
  assert.equal(hasCurrentHomeLane({ ...failed, isError: false, isPending: true }, { ...live, health: "live" }, "new"), false);
});

test("in Buy mode a held coin that left the lane keeps the mode's face and trades nothing", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  const faces = new Map<Element, BuyModeFaceHandle>();
  const register = (element: Element, face: BuyModeFaceHandle) => { faces.set(element, face); return () => { faces.delete(element); }; };
  const draw = (view: "grid" | "list", coins: AppHome["columns"]["new"]) => act(async () => root.render(
    <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><BuyModeFaces value={register}><DesktopGrid buyMode="0xme" coins={coins} view={view} /></BuyModeFaces></PresetPrefsProvider>));
  for (const view of ["grid", "list"] as const) {
    await draw(view, [CAT]);
    const [[element, face]] = [...faces] as [[Element, BuyModeFaceHandle]];
    assert.notEqual(face.coin().buy.blocked, "Can’t trade this coin here", view);
    const over = new window.Event("pointerover", { bubbles: true });
    Object.assign(over, { pointerType: "mouse" });
    await act(async () => element.dispatchEvent(over as unknown as Event));
    await draw(view, []);
    assert.ok(element.isConnected && element.closest("[inert]"), `${view}: the place is held`);
    assert.equal(faces.get(element), face, `${view}: with the same face`);
    for (const side of ["buy", "sell"] as const) assert.equal(face.coin()[side].blocked, "Can’t trade this coin here", `${view} ${side}`);
    assert.equal(element.querySelector("[aria-label*='Quick buy']"), null, `${view}: and no control of its own back`);
  }
});

test("a boosted coin holds second place with its mark in the list and the grid, and goes back the moment its time ends", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(() => act(async () => root.unmount()));
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  const coins = ["CAT", "DOG", "OWL"].map((symbol, at) => ({ ...CAT, symbol, coin_type: `0x${at + 1}::c::C`, launch_id: `0x${at + 1}`, progress_bps: 4_000 - at }));
  const order = () => [...new Set(page.innerHTML.match(/\b(?:CAT|DOG|OWL|Boosted)\b/g))];
  for (const [view, now] of [["list", 1_000], ["grid", 2_000]] as const) {
    await act(async () => root.render(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>
      <DesktopGrid coins={coins} key={view} nowMs={now} paid={[coins[2]!]} paidUntil={now + 1_000} view={view} /></PresetPrefsProvider>));
    assert.deepEqual(order(), ["CAT", "OWL", "Boosted", "DOG"], view);
    await act(async () => t.mock.timers.tick(1_000));
    assert.deepEqual(order(), ["CAT", "DOG", "OWL"], `${view}: its time is over`);
  }
});
