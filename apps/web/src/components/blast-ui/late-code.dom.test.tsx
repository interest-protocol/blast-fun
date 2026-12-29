import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act, Component, Suspense } = await import("react");
const { createPortal } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { lateCode, lateLazy, nothing, partFailed, windowFailed } = await import("./late-code.ts");
const { TradeFormFailed } = await import("./LateParts.tsx");

const lost = (): Promise<never> => Promise.reject(new Error("Failed to load chunk"));

class Page extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? "This page could not load" : this.props.children; }
}

async function draw(t: TestContext, part: ReactNode) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  await act(async () => root.render(<Page>The coin. <Suspense fallback="Loading">{part}</Suspense></Page>));
  return container;
}

test("a part lost with the connection arrives when the connection is back", async (t) => {
  let online = false;
  const Chart = lateLazy(async () => online ? () => <p>Chart</p> : lost(), partFailed("The chart"));
  const page = await draw(t, <Chart />);
  assert.equal(page.textContent, "The coin. Loading");
  online = true;
  await act(async () => { window.dispatchEvent(new window.Event("online")); });
  await waitFor(() => page.querySelector("p"), "the chart");
  assert.equal(page.textContent, "The coin. Chart");
});

test("a part that never arrives says so in its own place, and the page stays", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let asked = 0;
  const Trade = lateLazy(() => { asked += 1; return lost(); }, partFailed("The trade form"));
  const page = await draw(t, <Trade />);
  for (let second = 0; second < 14; second++) await act(async () => t.mock.timers.tick(1_000));
  assert.equal(page.textContent, "The coin. Loading");
  for (let second = 0; second < 3; second++) await act(async () => t.mock.timers.tick(1_000));
  assert.match(page.textContent ?? "", /^The coin\. The trade form did not load.*Reload$/);
  assert.ok(page.querySelector('[role="alert"] button'));
  assert.ok(asked > 3 && asked < 8, `${asked} requests`);
});

test("a window that never arrives closes itself, and a small extra is left out", async (t) => {
  t.mock.method(console, "error", () => {});
  let closed = 0;
  const Window = windowFailed("Settings");
  const page = await draw(t, <><Window {...{ close: () => { closed += 1; } }} />{nothing()}</>);
  assert.equal(closed, 1);
  assert.equal(page.textContent, "The coin. ");
});

test("code that is there is asked for once", async () => {
  let asked = 0;
  assert.equal(await lateCode(async () => ++asked), 1);
  assert.equal(asked, 1);
});

test("a request that hangs after a failure ends in time, and no new one follows", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let asked = 0;
  const read = lateCode(() => ++asked === 1 ? lost() : new Promise<never>(() => {})).then(() => "here", () => "failed");
  let ended = "";
  void read.then((how) => { ended = how; });
  for (let second = 0; second < 14; second++) { t.mock.timers.tick(1_000); await new Promise(setImmediate); }
  assert.equal(ended, "");
  for (let second = 0; second < 60; second++) { t.mock.timers.tick(1_000); await new Promise(setImmediate); }
  assert.equal(ended, "failed");
  assert.equal(asked, 2);
});

test("a trade form whose first request hangs says so after a minute, inside a closed sheet too", async (t) => {
  const { toast } = await import("sonner");
  t.mock.method(console, "error", () => {});
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let asked = 0;
  const Trade = lateLazy(() => { asked += 1; return new Promise<never>(() => {}); }, TradeFormFailed);
  const sheet = document.createElement("div");
  const said = () => toast.getToasts().filter((one) => String((one as { id: unknown }).id).startsWith("late-The trade form")).length;
  t.after(() => toast.dismiss());
  await draw(t, createPortal(<Suspense fallback="Loading"><Trade /></Suspense>, sheet));
  for (let second = 0; second < 59; second++) await act(async () => t.mock.timers.tick(1_000));
  assert.equal(sheet.textContent, "Loading", "a slow line has a minute");
  for (let second = 0; second < 2; second++) await act(async () => t.mock.timers.tick(1_000));
  assert.match(sheet.textContent ?? "", /The trade form did not load.*Reload$/);
  assert.equal(said(), 1);
  assert.equal(asked, 1);
});

test("code that arrived and broke is not asked for again", async () => {
  let asked = 0;
  await assert.rejects(lateCode(async () => { asked += 1; throw new TypeError("broken module"); }), /broken module/);
  assert.equal(asked, 1);
});

test("a trade form that failed inside a closed sheet is said in a toast too", async (t) => {
  const { toast } = await import("sonner");
  const shown = () => toast.getToasts().filter((one) => String((one as { id: unknown }).id).startsWith("late-The trade form")).length;
  await draw(t, <TradeFormFailed />);
  assert.equal(shown(), 0);
  await draw(t, createPortal(<TradeFormFailed />, document.createElement("div")));
  assert.equal(shown(), 1);
});
