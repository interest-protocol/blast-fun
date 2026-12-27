import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom("http://127.0.0.1/portfolio");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { usePressed } = await import("./use-pressed.ts");

test("a press opens what it went down on, and a key what is there now", async (t) => {
  const opened: string[] = [];
  const Line = ({ coin }: Readonly<{ coin: string }>) => <button {...usePressed(() => opened.push(coin))}>{coin}</button>;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(() => act(async () => root.unmount()));
  const show = (coin: string) => act(async () => root.render(<Line coin={coin} />));
  const send = (type: string, detail: number) => act(async () => { document.querySelector("button")!.dispatchEvent(testEvent(type, { detail })); });
  await show("first");
  await send("pointerdown", 0);
  await show("second");
  await send("click", 1);
  assert.deepEqual(opened, ["first"]);
  await send("pointerdown", 0);
  await show("third");
  await send("click", 0);
  assert.deepEqual(opened, ["first", "third"]);
});
