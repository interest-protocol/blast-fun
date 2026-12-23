import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, testEvent, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DataList, DataRow } = await import("./DataList.tsx");
const { MoreButton } = await import("./MoreRows.tsx");

let answer: (rows: number) => void;

function Paged() {
  const [count, setCount] = useState(2);
  const more = () => new Promise<void>(resolve => { answer = rows => { setCount(count + rows); resolve(); }; });
  return <DataList columns={["Coin", "Value"]} end={<><MoreButton onMore={more} /><button type="button">Clear</button></>} itemKey={String}
    items={Array.from({ length: count }, (_, index) => index)} label="Coins" row={index => <DataRow href={"/coin/" + index} name={"Coin " + index} value="1" />} />;
}

test("a press for more rows puts the keyboard on the first new one, unless the reader moved on or none came", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  await act(async () => root.render(<Paged />));
  const button = (text: string) => [...host.querySelectorAll<HTMLElement>("button")].find(item => item.textContent === text)!;
  const at = () => document.activeElement?.getAttribute("href") ?? document.activeElement?.textContent;
  const press = async (text: string) => { button(text).focus(); await act(async () => button(text).click()); };

  await press("Show more");
  await act(async () => answer(2));
  await waitFor(() => at() === "/coin/2", "the first new row");

  await press("Show more");
  window.dispatchEvent(testEvent("wheel"));
  await act(async () => answer(2));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
  assert.equal(at(), "Show more", "a reader who scrolled away is left alone");

  // Nothing came; rows that come later by themselves move nobody.
  await press("Show more");
  await act(async () => answer(0));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
  await press("Clear");
  assert.equal(at(), "Clear");
});
