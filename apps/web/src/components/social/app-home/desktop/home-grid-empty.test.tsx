import assert from "node:assert/strict";
import test from "node:test";

import { QueryClient, useQuery } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { APP_HOME_DEFAULT_PREFS } from "../app-home-model.ts";
import { useHomeController } from "../use-home-controller.ts";
import { NO_TAB_FILTER } from "./desktop-home-model.ts";
import { LaunchesPanel } from "./DesktopHomeLists.tsx";

const mascot = /src="\/blast-ui\/launches\/blast-girl-dance\.png"/;
const emptyBoard = { new: [], graduating: [], graduated: [] };
const noop = () => {};

function DesktopGrid({ pending = false }: Readonly<{ pending?: boolean }>) {
  const home = useHomeController(APP_HOME_DEFAULT_PREFS, noop);
  const read = useQuery({ queryKey: ["fixture"], queryFn: () => new Promise<never>(() => {}) }, new QueryClient());
  return <LaunchesPanel
    balances={null}
    board={pending ? null : emptyBoard}
    figuresOf={() => { throw new Error("The fixture has no coins"); }}
    filter={NO_TAB_FILTER}
    home={home}
    live={{
      arrivals: { seq: 0, items: [] },
      curves: new Map(),
      health: "live",
      launches: [],
      setPools: noop,
      stats: new Map(),
      trails: new Map(),
    }}
    nowMs={0}
    onMore={noop}
    onViewed={noop}
    pops={new Map()}
    presses={0}
    read={read}
    tap={noop}
    trading={false}
    view="grid"
  />;
}

test("an empty desktop Launches grid shows Blast Girl and its lane message", () => {
  const html = renderToStaticMarkup(<DesktopGrid />);
  assert.match(html, mascot);
  assert.match(html, /New launches land here live/);
  assert.doesNotMatch(renderToStaticMarkup(<DesktopGrid pending />), mascot);
});

test("the phone mascot appears only on a settled empty grid", () => {
  const pages = [{ key: "graduating", label: "Graduating", rows: null }];
  const props = { heading: "Launches", pages, empty: "Coins past 40% land here live" };
  const html = renderToStaticMarkup(<PhoneListCard {...props} showEmptyDance view="grid" />);
  assert.match(html, mascot);
  assert.match(html, /Coins past 40% land here live/);
  assert.doesNotMatch(renderToStaticMarkup(<PhoneListCard {...props} showEmptyDance view="list" />), mascot);
  assert.doesNotMatch(renderToStaticMarkup(<PhoneListCard {...props} showEmptyDance loading view="grid" />), mascot);
  assert.doesNotMatch(renderToStaticMarkup(<PhoneListCard {...props} empty="Home did not load" view="grid" />), mascot);
});
