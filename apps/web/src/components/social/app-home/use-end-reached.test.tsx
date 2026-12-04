import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { END_REACHED_MARGIN_PX, useEndReached } = await import("./use-end-reached");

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

function List({ grow, shown }: Readonly<{ grow: (() => void) | null; shown: number }>) {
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
