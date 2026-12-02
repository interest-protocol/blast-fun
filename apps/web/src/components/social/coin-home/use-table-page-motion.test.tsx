import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, recordAnimations, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const motion = recordAnimations();
const { act, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useTablePageMotion, TABLE_PAGE_SETTLED_EVENT } = await import("./use-table-page-motion");
const { TableFooter } = await import("./TableFooter");

function Board({ page, pending, onRows }: Readonly<{ page: number; pending: boolean; onRows: (next: number) => void }>) {
  const root = useRef<HTMLDivElement>(null);
  useTablePageMotion(root);
  return <div ref={root}><section data-section="coins"><span data-table-surface="" /><ol><li>Coin</li></ol>
    <TableFooter what="coins" page={page} rows={5} pages={3} onRows={onRows} onPage={() => undefined} pending={pending} />
  </section><section data-section="traders"><span data-other="" /></section></div>;
}

test("a slow page animates its committed resize; equal-size completion, viewport resize and unmount drop old measurements", async (t) => {
  let height = 100;
  let resize: () => void = () => undefined;
  let disconnected = false;
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  t.mock.property(globalThis, "ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe(element: Element) { if (element.querySelector(":scope > [data-section]")) resize = this.callback; }
    unobserve() {}
    disconnect() { disconnected = true; }
  } as unknown as typeof ResizeObserver);
  t.mock.method(dom.window, "requestAnimationFrame", (run: FrameRequestCallback) => { const id = ++nextFrame; frames.set(id, run); return id; });
  t.mock.method(dom.window, "cancelAnimationFrame", (id: number) => { frames.delete(id); });
  t.mock.method(dom.window.Element.prototype, "getBoundingClientRect", function (this: Element) {
    const top = this.hasAttribute("data-table-footer") ? height - 20 : 0;
    return { top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON() {} };
  });
  const container = dom.document.createElement("div"); container.setAttribute("data-blast-ui", ""); dom.document.body.append(container);
  const rows: number[] = [];
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const render = async (page: number, pending = false) => act(async () => root.render(<Board page={page} pending={pending} onRows={next => rows.push(next)} />));
  const start = async (detail = 1) => act(async () => { container.querySelector('[aria-label="Next page"]')!.dispatchEvent(testEvent("click", { detail })); });
  const frame = () => { const due = [...frames]; frames.clear(); for (const [, run] of due) run(0); };
  await render(1);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000 });
  await start();
  await render(2, true);
  assert.equal(frames.size, 0, "pending data cannot complete a page's motion lifecycle");
  await act(async () => { t.mock.timers.tick(20_000); });
  height = 60;
  await render(2);
  resize();
  assert.ok(motion.all.some(animation => animation.keyframes.some(value => value.transform === "scaleY(1)")), "the late answer still animates its real resize");
  assert.equal(frames.size, 0, "ResizeObserver consumed the measurement");
  let count = motion.all.length;
  await start();
  assert.ok(motion.all.every(animation => animation.playState === "idle"), "a new page cancels the interrupted animations");
  height = 65; resize();
  dom.window.dispatchEvent(new dom.window.Event("resize"));
  assert.ok(motion.all.every(animation => animation.playState === "idle"), "viewport changes also cancel running animations");
  count = motion.all.length;
  await start();
  container.querySelector('[data-other]')!.dispatchEvent(new dom.window.CustomEvent(TABLE_PAGE_SETTLED_EVENT, { bubbles: true }));
  assert.equal(frames.size, 0, "another table cannot complete this page");
  await render(1);
  await render(1, true);
  await render(1);
  assert.equal(frames.size, 1, "repeated completion replaces its previous frame");
  await start();
  assert.equal(frames.size, 0, "a new page cancels the preceding completion frame");
  await render(1, true); await render(1);
  frame(); frame();
  height = 80;
  resize();
  assert.equal(motion.all.length, count, "a settled equal-size page cannot animate a later unrelated resize");
  await start();
  dom.window.dispatchEvent(new dom.window.Event("resize"));
  height = 90; resize();
  assert.equal(motion.all.length, count, "viewport changes cancel stale geometry");
  await start();
  await start(0);
  height = 95; resize();
  assert.equal(motion.all.length, count, "keyboard activation cancels an earlier pointer snapshot");
  dom.window.reducedMotion = true;
  await start();
  height = 100; resize();
  assert.equal(motion.all.length, count, "reduced motion does not start geometry animations");
  dom.window.reducedMotion = false;
  const menu = async () => act(async () => { container.querySelector('[aria-label="Coins rows per page: 5 per page"]')!.dispatchEvent(testEvent("click", { detail: 1 })); });
  const option = (label: string) => [...dom.document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(item => item.textContent!.includes(label))!;
  await menu();
  await act(async () => option("10 per page").dispatchEvent(testEvent("click", { detail: 1 })));
  assert.deepEqual(rows, [10]);
  const afterPick = motion.all.length;
  height = 105; resize();
  assert.ok(motion.all.length > afterPick, "a rows selection measures before the layout changes");
  motion.finishAll();
  await menu();
  await act(async () => option("20 per page").dispatchEvent(testEvent("keydown", { key: "Enter", code: "Enter" })));
  assert.deepEqual(rows, [10, 20]);
  const afterKeyboardPick = motion.all.length;
  height = 110; resize();
  assert.equal(motion.all.length, afterKeyboardPick, "a keyboard rows selection stays still");
  await start();
  await render(2);
  assert.equal(frames.size, 1);
  await act(async () => root.unmount());
  assert.equal(frames.size, 0);
  assert.equal(disconnected, true);
});
