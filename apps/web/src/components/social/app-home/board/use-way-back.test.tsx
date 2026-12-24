import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { Activity, act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useListContent, useListRestoration, useListTraversal } = await import("#web/components/blast-ui/list-restoration.ts");
const { useWayBack } = await import("./use-way-back.ts");

type Way = ReturnType<typeof useWayBack>;
const onTop = () => Boolean((window.history.state as { board?: boolean } | null)?.board);
const everywhere = () => true;

/** Opens the board on a page of its own. `pressed`: the browser counts a press right now, as after a key. */
async function open(t: TestContext, { pressed = true, state = {} } = {}) {
  Object.defineProperty(window.navigator, "userActivation", { configurable: true, value: { isActive: pressed } });
  window.history.pushState({ __NA: true, ...state }, "");
  const before = window.history.length;
  const said: string[] = [];
  let way!: Way;
  const keep = (next: Way) => { way = next; };
  function Board() {
    // As in the site's shell, which tells the lists of every step back to them.
    useListTraversal(everywhere);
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

const waysOut: Readonly<Record<string, (way: Way) => void>> = { Back: () => window.history.back(), Exit: (way) => way.leave() };
for (const [name, go] of Object.entries(waysOut)) test(`Home never went away under the board: ${name} restores none of its lists, the next return does`, async (t) => {
  const restored: string[] = [];
  function List() {
    useListContent("rows", 40, (rows) => { restored.push(`${rows} rows`); });
    return <div ref={useListRestoration("home", null, () => { restored.push("place"); }, { restoreOnMount: "history-traversal" })} />;
  }
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const home = (mode: "visible" | "hidden") => act(async () => root.render(<Activity mode={mode}><List /></Activity>));
  await home("visible");
  const left = { blastLists: { home: { value: null, position: { top: 0, left: 0, row: null, offset: 0, focus: null } } }, blastListContent: { rows: 20 } };
  const { way } = await open(t, { state: left });
  restored.length = 0;
  await act(async () => go(way()));
  await waitFor(() => !onTop() && !way().open, "the board to close");
  // React starts the effects of a list again when something in Home had to wait.
  await home("hidden");
  await home("visible");
  assert.equal(restored.join(), "");
  window.history.pushState({ __NA: true }, "");
  window.history.back();
  await waitFor(() => restored.includes("20 rows") && restored.includes("place"), "the lists of a real return");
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
