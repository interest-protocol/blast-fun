import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useWayBack } = await import("./use-way-back.ts");

type Way = ReturnType<typeof useWayBack>;
const onTop = () => Boolean((window.history.state as { board?: boolean } | null)?.board);

/** Opens the board on a page of its own. `pressed`: the browser counts a press right now, as after a key. */
async function open(t: TestContext, { pressed = true, state = {} } = {}) {
  Object.defineProperty(window.navigator, "userActivation", { configurable: true, value: { isActive: pressed } });
  window.history.pushState({ __NA: true, ...state }, "");
  const before = window.history.length;
  const said: string[] = [];
  let way!: Way;
  const keep = (next: Way) => { way = next; };
  function Board() {
    const next = useWayBack((covered) => { said.push(covered ? "covers" : "uncovers"); }, () => { said.push("gone"); });
    useLayoutEffect(() => keep(next));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<Board />));
  return { said, way: () => way, steps: () => window.history.length - before };
}

test("Back leaves the board and stays on the page it was opened on", async (t) => {
  const { said, steps, way } = await open(t);
  assert.deepEqual([onTop(), steps()], [true, 1]);
  assert.equal((window.history.state as { __NA?: boolean }).__NA, true, "the router still knows the page");
  way().shown();
  window.history.back();
  await waitFor(() => !way().open, "the board to close");
  way().gone();
  assert.deepEqual(said, ["covers", "uncovers", "gone"]);
});

test("Exit takes the same step back, once, and what comes after waits until the board is gone", async (t) => {
  const { said, way } = await open(t);
  await act(async () => way().leaveTo(() => said.push("sign in")));
  await act(async () => way().leave());
  await waitFor(() => !onTop(), "the step back");
  way().shown();
  assert.deepEqual(said, ["uncovers"], "a board that leaves covers nothing any more");
  way().gone();
  assert.deepEqual(said, ["uncovers", "gone", "sign in"]);
});

test("after a hold the step waits for the finger to lift: without a press Safari's Back would leave the site", async (t) => {
  const { steps } = await open(t, { pressed: false });
  assert.deepEqual([onTop(), steps()], [false, 0]);
  await act(async () => { window.dispatchEvent(testEvent("pointerup")); });
  await act(async () => { window.dispatchEvent(testEvent("keyup")); });
  assert.deepEqual([onTop(), steps()], [true, 1]);
});

test("a page that was loaded again with the board on it gets no second step", async (t) => {
  const { steps } = await open(t, { state: { board: true } });
  assert.equal(steps(), 0);
});
