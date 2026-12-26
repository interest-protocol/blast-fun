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

/** The place a wallet's middle has on the page, by the drawing and what moves it. */
function placeOf(svg: Element, address: string) {
  const [x, y, k] = svg.querySelector(":scope > g")!.getAttribute("transform")!.match(/-?\d[\d.]*(?:e-\d+)?/g)!.map(Number) as [number, number, number];
  const [left = 0, top = 0, grown = 1] = (svg.parentElement!.style.transform.match(/-?\d[\d.]*(?:e-\d+)?/g) ?? []).map(Number);
  const node = placed.nodes.find(each => each.address === address)!;
  const pixels = WIDE / placed.layout.frame.width;
  return [(node.x * k + x) * pixels * grown + left, (node.y * k + y) * pixels * grown + top] as const;
}
const near = (a: readonly number[], b: readonly number[], what: string) => a.forEach((value, i) => assert.ok(Math.abs(value - b[i]!) < .01, `${what}: ${a} is not ${b}`));

test("a zoom keeps the wallet under the pointer there, as one picture and once it is drawn again", async t => {
  const { host } = await mount(t);
  const svg = host.querySelector("svg")!;
  const picture = svg.parentElement!;
  const drawn = () => svg.querySelector(":scope > g")!.getAttribute("transform");
  const resting = drawn();
  const { address } = placed.nodes[3]!;
  const at = placeOf(svg, address);
  const tag = host.querySelector<HTMLElement>("button[data-x]")!;
  const tagged = () => tag.style.translate.match(/-?[\d.]+/g)!.map(Number);
  await act(async () => { svg.dispatchEvent(testEvent("wheel", { ctrlKey: true, deltaY: -10, deltaMode: 0, clientX: at[0], clientY: at[1] })); });
  assert.match(picture.style.transform, /scale\(1\.1/);
  assert.equal(drawn(), resting, "no bubble is drawn again while it moves");
  near(placeOf(svg, address), at, "while it moves");
  const during = tagged();
  await waitFor(() => picture.style.transform === "", "the map is drawn again");
  assert.match(drawn()!, /scale\(1\.1/);
  near(placeOf(svg, address), at, "drawn again");
  near(tagged(), during, "the group's share");
});

test("a map drawn again where it was zoomed still offers the way back to the fit", async t => {
  const { host } = await mount(t, { current: zoomIdentity.translate(-50, -50).scale(2) });
  const buttons = host.querySelector('[aria-label="Fit the map"]')!.parentElement!;
  assert.equal(buttons.hasAttribute("data-off-fit"), true);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Fit the map"]')!.click());
  await waitFor(() => !buttons.hasAttribute("data-off-fit"), "the map fits again");
});

test("a finger that lands while a button zooms in already pans", async t => {
  const { host } = await mount(t);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click());
  assert.equal(host.querySelector("svg")!.hasAttribute("data-zoomed"), true);
});
