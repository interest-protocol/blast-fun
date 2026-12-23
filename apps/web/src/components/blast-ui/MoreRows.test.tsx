import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, testEvent, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DataList, DataRow } = await import("./DataList.tsx");
const { MoreButton } = await import("./MoreRows.tsx");

let answer: (...added: number[]) => void;

function Paged() {
  const [items, setItems] = useState([1, 9]);
  const more = () => new Promise<void>(resolve => { answer = (...added) => { setItems([...items, ...added].sort((a, b) => a - b)); resolve(); }; });
  return <DataList columns={["Coin", "Value"]} end={<><MoreButton onMore={more} /><button type="button">Clear</button></>} itemKey={String}
    items={items} label="Coins" row={coin => <DataRow href={"/coin/" + coin} name={"Coin " + coin} value="1" />} />;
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
  await act(async () => answer(5, 6));
  await waitFor(() => at() === "/coin/5", "the first new row, wherever the list's order puts it");

  await press("Show more");
  window.dispatchEvent(testEvent("wheel"));
  await act(async () => answer(10));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
  assert.equal(at(), "Show more", "a reader who scrolled away is left alone");

  await press("Show more");
  await act(async () => answer());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 60)); });
  assert.equal(at(), "Show more", "a press that brought nothing keeps the keyboard on the button");
});
