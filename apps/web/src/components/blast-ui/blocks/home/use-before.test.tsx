import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useBefore } = await import("./use-before.ts");

test("each written change rolls from the figure before it, and another timeframe rolls nothing", async (t) => {
  let before: ReturnType<typeof useBefore> | undefined;
  function Row(coin: Parameters<typeof useBefore>[0]) {
    before = useBefore(coin);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(() => root.unmount()));
  const show = async (marketCap: string, change: string, changePeriod = "24 hours") => {
    await act(async () => root.render(<Row change={{ text: change }} changePeriod={changePeriod} marketCap={marketCap} />));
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
