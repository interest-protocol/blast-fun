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
