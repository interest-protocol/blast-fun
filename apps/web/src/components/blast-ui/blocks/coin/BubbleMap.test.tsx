import assert from "node:assert/strict";
import test from "node:test";
import { zoomIdentity } from "d3-zoom";
import { evidenceFixture, LINKED_UNITS } from "./linked-holders.example-data.ts";
import { placeHolders } from "./map-placing.ts";
import { seriesByCluster } from "./map-series.ts";
import { NO_FILTER, shownLinks } from "./map-view.ts";
import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { BubbleMap } = await import("./BubbleMap.tsx");

const links = evidenceFixture();
const placed = placeHolders(links, 1, null);
const series = seriesByCluster(links);
const NOBODY: ReadonlySet<string> = new Set();
const WIDE = 1_000;

async function mount(t: test.TestContext, transform = { current: zoomIdentity }) {
  const before = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!;
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => WIDE });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    Object.defineProperty(Element.prototype, "clientWidth", before);
  });
  const svg = { current: null };
  const wide = { current: WIDE };
  const show = (services: boolean) => {
    const filter = { ...NO_FILTER, services };
    return act(async () => root.render(<BubbleMap svg={svg} wide={wide} transform={transform} links={links} units={LINKED_UNITS} placed={placed} series={series} names={new Map()} dev={null}
      listed={shownLinks(links, filter, 6)} filter={filter} selected={null} joined={NOBODY} linked={NOBODY} onSelect={() => {}} onBusy={() => {}} />));
  };
  await show(true);
  return { host, show, wallet: (address: string) => host.querySelector(`[data-id="${address}"]`) };
}

test("services turned back on get their words back", async t => {
  const { address } = links.holders.find(({ service }) => service)!;
  const { show, wallet } = await mount(t);
  const said = () => wallet(address)?.querySelector("[data-label]")?.hasAttribute("data-shown");
  assert.equal(said(), true);
  await show(false);
  assert.equal(wallet(address), null);
  await show(true);
  assert.equal(said(), true);
});

test("a wallet partly off a zoomed map still says who it is, inside the map", async t => {
  const node = placed.nodes[0]!;
  // Its middle is left of the map, with its right side still on it.
  const k = 4;
  const top = 50 - node.y * k;
  const { host, wallet } = await mount(t, { current: zoomIdentity.translate(-(node.x + node.r / 2) * k, top).scale(k) });
  await act(async () => { wallet(node.address)!.querySelector("[data-wallet]")!.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })); });
  const tip = [...host.querySelectorAll<HTMLElement>("[data-shown][data-r]")].find(element => element.tagName === "DIV")!;
  assert.equal(tip.inert, false);
  assert.match(tip.style.translate, /^0px /);
});

test("a zoom moves the drawn map as one picture, and draws it again once it stops", async t => {
  const { host } = await mount(t);
  const svg = host.querySelector("svg")!;
  const picture = svg.parentElement!;
  const drawn = () => svg.querySelector(":scope > g")!.getAttribute("transform");
  const resting = drawn();
  await act(async () => { svg.dispatchEvent(testEvent("wheel", { ctrlKey: true, deltaY: -10, deltaMode: 0, clientX: 0, clientY: 0 })); });
  assert.match(picture.style.transform, /scale\(1\.1/);
  assert.equal(drawn(), resting, "no bubble is drawn again while it moves");
  await waitFor(() => picture.style.transform === "", "the map is drawn again");
  assert.match(drawn()!, /scale\(1\.1/);
});
