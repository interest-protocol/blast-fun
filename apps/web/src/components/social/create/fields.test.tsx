import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, setInputValue } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CrIn, FoldSection, useFold } = await import("./fields");

function Figure({ start }: Readonly<{ start: number }>) {
  const [value, setValue] = useState<string | number>(start);
  return <CrIn bad={false} label="First buy amount" onLeave={() => undefined} onValue={setValue} path="first_buy" type="money" value={value} />;
}

test("#1012: a zero figure starts empty under a 0 placeholder, so typing is exactly what shows", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Figure start={0} />));
  const input = container.querySelector("input")!;
  assert.equal(input.value, "");
  assert.equal(input.getAttribute("placeholder"), "0");
  await act(async () => { setInputValue(input, "250"); input.dispatchEvent(new dom.window.Event("input", { bubbles: true })); });
  assert.equal(input.value, "250", "not 0250");
  await act(async () => root.render(<Figure key="set" start={1_500} />));
  assert.equal(container.querySelector("input")!.value, "1,500", "a figure that is set still shows");
});

function Folded({ errors }: Readonly<{ errors: string }>) {
  const fold = useFold(errors, 0);
  return <FoldSection fold={fold} id="join" sectionId="cr-join" title="Who can join" value="Anyone">Fields</FoldSection>;
}

test("a part an error opened stays open once the error is fixed, and a creator can still fold it", async (t) => {
  const container = dom.document.createElement("div"); dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const show = (errors: string) => act(async () => root.render(<Folded errors={errors} />));
  const row = () => container.querySelector("button")!;
  const open = () => row().getAttribute("aria-expanded");
  await show("");
  assert.equal(open(), "false");
  await show("wallet_cap");
  assert.equal(open(), "true");
  await show("");
  assert.equal(open(), "true", "fixing the last error does not fold it under the creator's hands");
  await act(async () => row().click());
  assert.equal(open(), "false");
  await show("wallet_cap");
  assert.equal(open(), "true", "a new error opens it again");
});
