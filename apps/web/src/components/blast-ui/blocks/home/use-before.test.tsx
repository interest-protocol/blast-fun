import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useBefore } = await import("./use-before.ts");
const { DesktopCoinRow } = await import("./desktop/DesktopCoinRow.tsx");
const { NEW_GRID } = await import("./desktop/example-coins.ts");
const { PhoneCoinRow } = await import("./phone/PhoneCoinRow.tsx");
const { BOARD_NEW } = await import("./phone/example-phone-coins.ts");

test("each written change rolls from the figure before it, and another timeframe rolls nothing", async (t) => {
  let before: ReturnType<typeof useBefore> | undefined;
  function Row(coin: Parameters<typeof useBefore>[0]) {
    before = useBefore(coin);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(() => root.unmount()));
  const show = async (marketCap: string, change: string, changePeriod = "24 hours") => {
    await act(async () => root.render(<Row change={{ text: change, dir: "up" }} changePeriod={changePeriod} marketCap={marketCap} />));
    return before;
  };
  assert.deepEqual(await show("$4K", "+1.0%"), { tick: 0 }, "nothing before the first");
  assert.deepEqual(await show("$4K", "+1.1%"), { marketCap: "$4K", change: "+1.0%", tick: 1 });
  assert.deepEqual(await show("$4K", "+1.1%"), { marketCap: "$4K", change: "+1.0%", tick: 1 }, "the same words again");
  assert.deepEqual(await show("$4.1K", "+1.2%"), { marketCap: "$4K", change: "+1.1%", tick: 2 });
  const { marketCap, change } = (await show("$4.1K", "+0.3%", "1 hour"))!;
  assert.deepEqual([marketCap, change], [undefined, undefined]);
  assert.equal((await show("$4.1K", "+0.4%", "1 hour"))!.change, "+0.3%");
});

const POP = { id: 1, side: "buy", usd: "40" } as const;
const press = { onQuickBuy: () => {}, quickBuy: null };
const wrote = (marketCap: string, change: string) => ({ marketCap, change: { text: change, dir: "up" as const } });
type Shown = ReturnType<typeof wrote> & Readonly<{ pop?: typeof POP }>;
const rows = {
  desktop: ({ pop, ...figures }: Shown) => <DesktopCoinRow {...press} coin={{ ...NEW_GRID[0]!, ...figures }} lane="new" pop={pop} />,
  phone: ({ pop, ...figures }: Shown) => <PhoneCoinRow {...press} coin={{ ...BOARD_NEW[0]!, ...figures }} lane="new" pop={pop} />,
  "phone, graduated": ({ pop, ...figures }: Shown) => <PhoneCoinRow {...press} coin={{ ...BOARD_NEW[0]!, ...figures }} lane="graduated" pop={pop} />,
};

for (const [name, Row] of Object.entries(rows)) {
  test(`a trade never starts a roll again: ${name} row`, async (t) => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    t.after(async () => {
      await act(() => root.unmount());
      container.remove();
    });
    /** The digits that roll in, and the change's flash. */
    const rolls = async (shown: Shown) => {
      await act(async () => root.render(<Row {...shown} />));
      return [...container.querySelectorAll(".rl, [data-fx]:not([data-fx=''])")].map((node) => node.getAttribute("data-fx") ?? node.textContent);
    };
    assert.deepEqual(await rolls(wrote("$4.1M", "+1.0%")), []);
    const rolled = await rolls(wrote("$4.2M", "+1.3%"));
    assert.deepEqual(rolled.filter((text) => /^\d$/.test(text!)), ["2", "3"]);
    assert.deepEqual(await rolls({ ...wrote("$4.2M", "+1.3%"), pop: POP }), [], "a $40 buy that changes no figure");
    assert.deepEqual(await rolls(wrote("$4.2M", "+1.3%")), [], "it is over");
    assert.deepEqual(await rolls({ ...wrote("$4.4M", "+1.5%"), pop: POP }), [], "a buy that changes both");
    assert.deepEqual(await rolls(wrote("$4.4M", "+1.5%")), [], "it is over too");
    assert.deepEqual((await rolls(wrote("$4.5M", "+1.6%"))).length, rolled.length, "the next change rolls");
  });
}

test("only changed places have a decorative outgoing digit, never a previous unit or a stale quote", async t => {
  const { LiveRollText } = await import("../../kit/LiveRollText.tsx");
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const show = async (text: string | null) => {
    await act(async () => root.render(<LiveRollText text={text} />));
    assert.equal(container.textContent, text ?? "");
    return [...container.querySelectorAll('[aria-hidden="true"][data-before]')].map(face => face.getAttribute("data-before"));
  };
  assert.deepEqual(await show("$174K"), []);
  assert.deepEqual(await show("$171K"), ["4"]);
  assert.deepEqual(await show("$173K"), ["1"]);
  assert.deepEqual(await show("$1.2M"), []);
  assert.deepEqual(await show(null), []);
  assert.deepEqual(await show("−1.2%"), []);
  assert.deepEqual(await show("−2.3%"), ["1", "2"]);
  for (const changedFormat of ["+9.9%", "+10.0%", "+9.8%", "0.0%", "−1.0%"]) {
    assert.deepEqual(await show(changedFormat), []);
  }
});

test("a live sparkline follows the last painted frame, stops at the latest quote and skips window changes", async t => {
  const { Sparkline } = await import("../../kit/Sparkline.tsx");
  const { sparkPaths } = await import("../../kit/sparkline-data.ts");
  const { setMotionMode, motionMode } = await import("../../../ui-libraries/motion-mode.ts");
  const mode = motionMode();
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(() => root.unmount());
    setMotionMode(mode);
  });
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "requestAnimationFrame", (draw: FrameRequestCallback) => {
    frames.set(++id, draw);
    return id;
  });
  t.mock.method(globalThis, "cancelAnimationFrame", (frame: number) => frames.delete(frame));
  const advance = (ms: number) => {
    now += ms;
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach(draw => draw(now));
  };
  const path = () => container.querySelector(".ln")!.getAttribute("d");
  const tip = () => container.querySelector("[data-spark-tip]")?.getAttribute("opacity");
  const show = async (values: number[], series: string | null = "test:Live") => {
    await act(async () => root.render(<Sparkline form="row" series={series ?? undefined} values={values} />));
  };
  setMotionMode("Full");
  await show([3, 5, 4]);
  assert.equal(frames.size, 0);
  await show([3, 5, 4, 2]);
  advance(60);
  const mid = path();
  assert.notEqual(mid, sparkPaths([3, 5, 4, 2]).line);
  assert.equal(container.querySelector(".ar")!.getAttribute("d"), mid + " L100 30 L0 30 Z");
  assert.ok(Number(tip()) > 0);
  await show([3, 5, 4, 6]);
  assert.equal(path(), mid);
  await show([3, 5, 4, 6]);
  assert.equal(frames.size, 1);
  advance(300);
  assert.equal(path(), sparkPaths([3, 5, 4, 6]).line);
  assert.equal(tip(), "0");
  assert.equal(frames.size, 0);
  await show([1, 2], "24h");
  await show([10_000, 10_180], null);
  await show([10_000, 10_250], null);
  assert.equal(tip(), undefined);
  await show([2, 1]);
  assert.equal(frames.size, 0, "a fallback is never an observed price");
  for (const setting of ["Off", "Subtle"] as const) {
    setMotionMode(setting);
    await show([1, ++id]);
    assert.equal(frames.size, 0);
  }
});
