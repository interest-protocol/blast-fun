import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ListEnd } = await import("./ListEnd.tsx");
const { END_REACHED_MARGIN_PX, useEndReached } = await import("#web/lib/use-end-reached.ts");

type Watcher = Readonly<{ margin: string; reach: () => void; live: () => boolean }>;

let watchers: Watcher[] = [];

/** jsdom has no layout, so nothing ever intersects: the test says when the end comes into view. */
class TestObserver {
  private readonly report: (entries: readonly Readonly<{ isIntersecting: boolean }>[]) => void;
  private readonly margin: string;
  private open = true;
  constructor(report: TestObserver["report"], options?: Readonly<{ rootMargin?: string }>) {
    this.report = report;
    this.margin = options?.rootMargin ?? "";
  }
  observe() {
    watchers.push({ margin: this.margin, reach: () => this.report([{ isIntersecting: true }]), live: () => this.open });
  }
  disconnect() { this.open = false; }
}

function List({ grow, shown }: Readonly<{ grow: (() => void) | null; shown: number | string }>) {
  const end = useEndReached(grow, shown);
  return <div ref={end} />;
}

/** The watcher that is still connected; a re-arm leaves the old one behind, disconnected. */
const watching = () => watchers.filter((one) => one.live());

test("the rows after a list are asked for once as its end comes into view, and again once it has grown", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  watchers = [];
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: TestObserver, writable: true });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: previous, writable: true });
  });

  let asked = 0;
  const grow = () => { asked++; };
  await act(async () => root.render(<List grow={grow} shown={10} />));
  assert.equal(watching().length, 1, "the end of the list is watched");
  assert.equal(watching()[0]!.margin, `${END_REACHED_MARGIN_PX}px 0px`, "from the ledgered distance");

  await act(async () => { watching()[0]!.reach(); });
  assert.equal(asked, 1, "reaching the end asks for the rows after it");

  await act(async () => { watching()[0]!.reach(); });
  assert.equal(asked, 1, "and asks once, however often the end is reported in view");

  // A re-render with the same rows re-arms nothing new: the ask already went out for these.
  await act(async () => root.render(<List grow={() => { asked++; }} shown={10} />));
  await act(async () => { watching()[0]!.reach(); });
  assert.equal(asked, 1, "a fresh callback does not buy a second ask for the same rows");

  await act(async () => root.render(<List grow={grow} shown={20} />));
  assert.equal(watching().length, 1, "the grown list is watched once, not twice");
  await act(async () => { watching()[0]!.reach(); });
  assert.equal(asked, 2, "and the end asks again once the rows it asked for are there");

  await act(async () => root.render(<List grow={null} shown={20} />));
  assert.equal(watching().length, 0, "with nothing left to ask for, nothing is watched");
});

test("a refreshed Posts page with the same count can ask for more exactly once", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  watchers = [];
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: TestObserver, writable: true });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: previous, writable: true });
  });

  let asked = 0;
  const grow = () => { asked++; };
  await act(async () => root.render(<List grow={grow} shown="0:20" />));
  await act(async () => watching()[0]!.reach());
  assert.equal(asked, 1);
  await act(async () => root.render(<List grow={grow} shown="0:40" />));
  const retired = watching()[0]!;
  await act(async () => root.render(<List grow={null} shown="1:20" />));
  assert.equal(watching().length, 0, "don't ask for older pages while refreshing the top");
  await act(async () => root.render(<List grow={grow} shown="1:20" />));
  await act(async () => retired.reach());
  assert.equal(asked, 1, "an older observer notification must not spend the new page's request");
  await act(async () => watching()[0]!.reach());
  await act(async () => watching()[0]!.reach());
  assert.equal(asked, 2, "the first refreshed page can ask once even though its count was seen before");
});

test("the list retries the failed page and keeps its button focused while waiting", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  let next = 0;
  let retried = 0;
  const onMore = () => { next++; };
  const retry = () => { retried++; };
  await act(async () => root.render(<ListEnd label="Loading more coins" more onMore={onMore} retry={retry} shown={20} />));
  const retryButton = container.querySelector("button")!;
  retryButton.focus();
  await act(async () => retryButton.click());
  assert.equal(retried, 1, "the failed size is requested again");
  assert.equal(next, 0, "retry does not spend another pagination step");

  await act(async () => root.render(<ListEnd label="Loading more coins" more onMore={onMore} pending retry={retry} shown={20} />));
  assert.equal(document.activeElement, retryButton, "the button stays mounted and focused");
  assert.equal(retryButton.getAttribute("aria-busy"), "true");
  await act(async () => retryButton.click());
  assert.equal(retried, 1, "the pending request is not repeated");
});

for (const panelScroll of [true, false]) test("one new scroll per cursor in " + (panelScroll ? "panel" : "window"), async t => {
  const panel = document.createElement("div");
  panel.setAttribute("data-activity-panel", "trades");
  document.body.append(panel);
  const root = createRoot(panel);
  watchers = [];
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: TestObserver, writable: true });
  t.after(async () => {
    await act(async () => root.unmount());
    panel.remove();
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: previous, writable: true });
  });
  let asks = 0;
  const grow = () => { asks++; };
  function Filtered({ cursor }: Readonly<{ cursor: number }>) {
    const marker = useEndReached(grow, cursor, 160, panelScroll ? "[data-activity-panel]" : undefined, true);
    return <div ref={marker} />;
  }
  for (const cursor of [200, 250]) {
    await act(async () => root.render(<Filtered cursor={cursor} />));
    assert.equal(watching().length, 0);
    (panelScroll ? panel : window).dispatchEvent(new document.defaultView!.Event("scroll"));
    assert.equal(watching().length, 1);
    watching()[0]!.reach();
    watching()[0]!.reach();
    assert.equal(asks, cursor === 200 ? 1 : 2);
  }
});
