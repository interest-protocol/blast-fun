import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DataList, DataRow } = await import("./DataList.tsx");

test("a virtual list on a wide screen draws lines of two, and every record is still one numbered item", async (t) => {
  const own = globalThis.getComputedStyle;
  t.mock.method(globalThis, "getComputedStyle", (element: Element) => {
    const style = own(element);
    return new Proxy(style, { get: (target, key) => key === "getPropertyValue" ? (name: string) => name === "--list-columns" ? " 2" : target.getPropertyValue(name) : Reflect.get(target, key) });
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const names = ["AUG", "KITE", "MOON", "SNOW", "TIDE"];
  await act(async () => root.render(<DataList columns={["Coin", "Value"]} itemKey={name => name} items={names} label="Trades" row={name => <DataRow name={name} />} virtual />));
  await waitFor(() => host.querySelectorAll('[role="listitem"]').length === names.length, "all the rows");
  const items = [...host.querySelectorAll('[role="listitem"]')];
  assert.deepEqual(items.map(item => item.textContent), names);
  assert.deepEqual(items.map(item => item.getAttribute("aria-posinset") + "/" + item.getAttribute("aria-setsize")), ["1/5", "2/5", "3/5", "4/5", "5/5"]);
  // "Show more" finds the first new record by this number.
  assert.deepEqual([...host.querySelectorAll<HTMLElement>("[data-item-index]")].map(item => item.dataset.itemIndex + item.textContent!), names.map((name, index) => index + name));
  assert.deepEqual([...host.querySelectorAll("li")].map(line => line.querySelectorAll('[role="listitem"]').length), [2, 2, 1]);
});
