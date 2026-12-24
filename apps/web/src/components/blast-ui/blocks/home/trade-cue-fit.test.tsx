import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const LINE = 80;
let layouts = 0, stale = false;
/** Reads a width as the browser does: the first read after a write lays the page out again. */
const read = (width: (element: HTMLElement) => number) => ({ configurable: true, get(this: HTMLElement) { if (stale) layouts++; stale = false; return width(this); } });
const wide = (cue: HTMLElement) => Number(/\d+/.exec(cue.textContent ?? "")![0]) + (cue.hasAttribute("data-tight") ? 0 : 20);
Object.defineProperty(window.HTMLElement.prototype, "clientWidth", read(() => LINE + 1));
Object.defineProperty(window.HTMLElement.prototype, "offsetWidth", read(wide));
for (const [host, name] of [[window.Element.prototype, "setAttribute"], [window.Element.prototype, "removeAttribute"], [window.CSSStyleDeclaration.prototype, "setProperty"]] as const) {
  const write = (host as unknown as Record<string, (...args: unknown[]) => unknown>)[name]!;
  Object.defineProperty(host, name, { configurable: true, value(this: unknown, ...args: unknown[]) { stale = true; return write.apply(this, args); } });
}
const watched = new Set<Element>();
let resized: (elements: readonly Element[]) => void = () => { throw new Error("no line is watched"); };
Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class {
  constructor(tell: (changes: { target: Element }[]) => void) { resized = (elements) => tell(elements.map((target) => ({ target }))); }
  observe(element: Element) { watched.add(element); }
  unobserve(element: Element) { watched.delete(element); }
} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinMeta } = await import("./CoinMeta.tsx");

test("a burst of trades fits every figure to its line with one measuring, not one for each", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  // Wide enough with "Buy"; wide enough without it; too wide even then.
  const texts = ["40 SUI", "70 SUI", "160 SUI"];
  await act(async () => root.render(<>{texts.map((quote, id) => <CoinMeta key={quote} oneLine pop={{ id, side: "buy", usd: null, quote }} />)}</>));
  layouts = 0;
  resized([...watched]);
  const cues = [...host.querySelectorAll<HTMLElement>("[data-tier]")];
  assert.deepEqual(cues.map((cue) => [cue.hasAttribute("data-tight"), cue.style.getPropertyValue("--cue-fit")]), [[false, "1"], [true, "1"], [true, "0.5"]]);
  assert.ok(layouts <= 3, `${layouts} layouts for ${cues.length} trades`);
  await act(async () => root.unmount());
  assert.equal(watched.size, 0, "a trade that is over is not watched");
});
