import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ListEnd } = await import("./ListEnd");

test("the foot of a list: the ring while more is coming, a button only when the ask failed", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });

  await act(async () => root.render(<ListEnd label="Loading more coins" more={false} onMore={() => {}} shown={10} />));
  assert.equal(container.innerHTML, "", "a list with nothing under it draws no foot at all");

  await act(async () => root.render(<ListEnd label="Loading more coins" more onMore={() => {}} shown={10} />));
  assert.equal(container.querySelectorAll("button").length, 0, "a list that can grow by itself asks nobody to press anything");
  assert.ok(container.querySelector(".k-spinrow"), "it shows the ring at its end instead");
  assert.match(container.textContent ?? "", /Loading more coins/, "and says so where only a reader of screens can hear it");

  let asked = 0;
  await act(async () => root.render(<ListEnd label="Loading more coins" more onMore={() => assert.fail("retry should not grow the page")} retry={() => { asked++; }} shown={10} />));
  const button = container.querySelector("button");
  assert.equal(button?.textContent?.trim(), "Try again", "a read that failed hands the reader the button back");
  await act(async () => { button!.click(); });
  assert.equal(asked, 1, "which asks for the rows again");
});
