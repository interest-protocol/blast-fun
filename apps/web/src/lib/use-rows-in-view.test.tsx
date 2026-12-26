import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useRowsInView } = await import("./use-rows-in-view.ts");

test("a list hears of the rows in view once the scroll rests, not once for each row that passes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cross!: (row: string, isIntersecting: boolean) => void;
  class TestObserver {
    constructor(report: (entries: readonly object[]) => void) {
      cross = (row, isIntersecting) => report([{ target: document.querySelector(`[data-stat="${row}"]`), isIntersecting }]);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const previous = globalThis.IntersectionObserver;
  Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: TestObserver, writable: true });
  const heard: (string[] | null)[] = [];
  function List() {
    const [visible, observe] = useRowsInView(true, 200);
    heard.push(visible && [...visible]);
    return ["a", "b", "c"].map((row) => <div data-stat={row} key={row} ref={observe} />);
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: previous, writable: true });
  });
  await act(async () => root.render(<List />));
  await act(async () => { cross("a", true); cross("b", true); });
  await act(async () => { t.mock.timers.tick(199); cross("a", false); cross("c", true); });
  await act(async () => t.mock.timers.tick(199));
  assert.deepEqual(heard, [null], "still scrolling");
  await act(async () => t.mock.timers.tick(1));
  assert.deepEqual(heard, [null, ["b", "c"]]);
});
