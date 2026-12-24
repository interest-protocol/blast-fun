import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
let tell: (ring: Element, seen: boolean) => void = () => { throw new Error("no ring is watched"); };
const watched = new Set<Element>();
Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: class {
  constructor(callback: (entries: { target: Element; isIntersecting: boolean }[]) => void) { tell = (target, isIntersecting) => callback([{ target, isIntersecting }]); }
  observe(ring: Element) { watched.add(ring); }
  unobserve(ring: Element) { watched.delete(ring); }
} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { KitDefs } = await import("./icons-coin.tsx");
const { TileRing } = await import("./Tile.tsx");

/** The gold gradient beside one ring for each progress. */
async function rings(...progress: number[]) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (all: number[]) => act(async () => root.render(<><KitDefs />{all.map((at) => <TileRing key={at} form="rich" progress={at} symbol={`C${at}`} />)}</>));
  await draw(progress);
  return { draw, end: () => act(async () => root.unmount()), shines: () => host.querySelector("#lr-gold")!.hasAttribute("data-shining") };
}

test("the gold shine runs only while a gold ring is on screen", async () => {
  const page = await rings(40, 92, 97);
  assert.equal(watched.size, 2, "only the gold rings are watched");
  const [first, second] = [...watched] as [Element, Element];
  assert.equal(page.shines(), false, "nothing is on screen yet");
  await act(async () => { tell(first, true); tell(second, true); });
  assert.equal(page.shines(), true);
  await act(async () => tell(first, false));
  assert.equal(page.shines(), true, "the other gold ring is still on screen");
  await act(async () => tell(second, false));
  assert.equal(page.shines(), false);
  await page.end();
});

test("a gold ring that is taken away stops the shine", async () => {
  const page = await rings(95);
  const [ring] = [...watched] as [Element];
  await act(async () => tell(ring, true));
  assert.equal(page.shines(), true);
  await page.draw([20]);
  assert.equal(page.shines(), false);
  await act(async () => tell(ring, true));
  assert.equal(page.shines(), false, "a late report about it changes nothing");
  assert.equal(watched.size, 0, "nothing is left to watch");
  await page.end();
});
