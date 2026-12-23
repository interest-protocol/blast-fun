import assert from "node:assert/strict";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import test from "node:test";

import { QueryClient, useQuery } from "@tanstack/react-query";

import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { renderToStaticMarkup } from "react-dom/server";

import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { APP_HOME_DEFAULT_PREFS, type AppHomePrefs } from "../app-home-model.ts";
import { hasCurrentHomeLane, useHomeTradeHistory } from "../use-home-board.ts";
import { useHomeController } from "../use-home-controller.ts";
import { LaunchesPanel } from "./DesktopHomeLists.tsx";

const mascot = /src="\/blast-ui\/launches\/blast-girl-dance\.png"/;
const emptyBoard = { new: [], graduating: [], graduated: [] };
const noop = () => {};

function DesktopGrid({ pending = false, failed = false, prefs = APP_HOME_DEFAULT_PREFS }: Readonly<{ pending?: boolean; failed?: boolean; prefs?: AppHomePrefs }>) {
  const home = useHomeController(prefs, noop);
  const read = useQuery({
    queryKey: ["fixture"], queryFn: () => new Promise<AppHome>(() => {}),
    initialData: pending ? undefined : { window: "24h", clock_ms: 0, columns: emptyBoard, as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } },
  }, new QueryClient());
  return <LaunchesPanel
    personal={{ held: false, followed: false, reason: null, members: null, readIds: new Set(), clear: noop, controls: <></>, key: "", notice: failed ? <>Positions unavailable</> : null, waiting: false, failed, active: failed, filter: (lanes) => lanes }}
    balances={null}
    buyMode={null}
    board={pending ? null : emptyBoard}
    figuresOf={() => { throw new Error("The fixture has no coins"); }}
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
    nowMs={0}
    onMore={noop}
    pops={new Map()}
    presses={0}
    quickSell={() => ({ disabled: true, onSell: noop })}
    read={read}
    staleLaneBoard={false}
    stats={new Map()}
    tap={noop}
    tradeHistory={useHomeTradeHistory()}
    trading={false}
    view="grid"
  />;
}

test("an empty desktop Launches grid uses one quiet lane message", () => {
  const html = renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid /></PresetPrefsProvider>);
  assert.doesNotMatch(html, mascot);
  assert.match(html, /data-empty-state.*?<svg/);
  assert.match(html, /No new launches/);
  assert.doesNotMatch(renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><DesktopGrid pending /></PresetPrefsProvider>), mascot);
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
