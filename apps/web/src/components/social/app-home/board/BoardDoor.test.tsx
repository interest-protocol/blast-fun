import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { toast } from "sonner";

import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { BoardDoor as Door } from "./BoardDoor.tsx";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
/** The board's file, and what a load of it waits for. Every load is a new one. */
const file = { arrives: Promise.resolve(), url: "", loads: 0 };
Object.assign(globalThis, { boardFile: file });
registerHooks({
  resolve(specifier, context, next) {
    if (!context.parentURL?.endsWith("/BoardDoor.tsx") || specifier !== "./BoardScreen.tsx") return next(specifier, context);
    const stub = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))};
      document.documentElement.setAttribute("data-board-loaded", "${file.loads += 1}");
      await boardFile.arrives;
      export const BoardScreen = ({ onGone }) => createElement("button", { "data-board-screen": "", onClick: onGone });`;
    file.url = `data:text/javascript,${encodeURIComponent(stub)}`;
    return { shortCircuit: true, url: file.url };
  },
});
const { BoardDoor } = await import("./BoardDoor.tsx");
/** A mouse and a key count as a press at once, a finger only when it lifts. */
const activation = { isActive: true };
Object.defineProperty(window.navigator, "userActivation", { configurable: true, value: activation });
const onTop = () => Boolean((window.history.state as { board?: boolean } | null)?.board);

/** Home's header with its helmet, and the door. The hold ends only when the test says so. */
async function home(t: TestContext) {
  window.history.pushState({ __NA: true }, "");
  const holds: (null | (() => void))[] = [];
  t.mock.method(window, "setTimeout", (run: () => void) => holds.push(run));
  t.mock.method(window, "clearTimeout", (at?: number) => { if (at) holds[at - 1] = null; });
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  page.innerHTML = '<header><a data-board-door href="#home"><svg></svg></a><a href="#home">Home</a><input></header><main></main>';
  const root = createRoot(page.querySelector("main")!);
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(<BoardDoor {...{} as Parameters<typeof Door>[0]} />));
  const helmet = page.querySelector("svg")!;
  const fire = async (target: Element, type: string, fields: Record<string, unknown> = {}) => {
    const event = testEvent(type, { isPrimary: true, button: 0, clientX: 20, clientY: 20, detail: 1, timeStamp: 0, ...fields });
    await act(async () => { target.dispatchEvent(event); });
    return event;
  };
  return {
    fire, helmet, page,
    leave: () => act(async () => root.unmount()),
    screen: () => page.querySelector<HTMLButtonElement>("[data-board-screen]"),
    opened: () => waitFor(() => page.querySelector<HTMLButtonElement>("[data-board-screen]"), "the board"),
    /** The time of a full hold passes. */
    held: () => act(async () => { for (const run of holds.splice(0)) run?.(); }),
    key: (target: Element, key = "*") => fire(target, "keydown", { key }),
  };
}

test("nothing of the board is loaded until the key is pressed outside a field", async (t) => {
  const { key, opened, page, screen } = await home(t);
  const loaded = () => document.documentElement.hasAttribute("data-board-loaded");
  await key(page.querySelector("input")!);
  await key(page, "8");
  assert.deepEqual([loaded(), screen()], [false, null]);
  await key(page);
  const board = await opened();
  assert.equal(loaded(), true);
  await act(async () => board.click());
  assert.equal(screen(), null);
  await key(page);
  await opened();
});

test("holding the helmet opens the board, and letting go of it is no click on it", async (t) => {
  const { fire, held, helmet, opened } = await home(t);
  await fire(helmet, "pointerdown");
  assert.equal((await fire(helmet, "contextmenu")).defaultPrevented, true);
  await held();
  await opened();
  await fire(helmet, "pointerup");
  // Some phones give the click of a finger the detail of a key.
  assert.equal((await fire(helmet, "click", { detail: 0 })).defaultPrevented, true);
  assert.equal((await fire(helmet, "click")).defaultPrevented, false, "the next click is one");
});

test("a full hold opens the board also when a busy page hears of the lift before its timer", async (t) => {
  const { fire, helmet, opened, screen } = await home(t);
  await fire(helmet, "pointerdown", { timeStamp: 1_000 });
  await fire(helmet, "pointerup", { timeStamp: 1_740 });
  assert.equal(screen(), null, "too short");
  await fire(helmet, "pointerdown", { timeStamp: 3_000 });
  await fire(helmet, "pointerup", { timeStamp: 3_760 });
  await opened();
  assert.equal((await fire(helmet, "click")).defaultPrevented, true);
});

test("a key opens the helmet's link after a hold that no click followed", async (t) => {
  const { fire, held, helmet, key, page } = await home(t);
  await fire(helmet, "pointerdown");
  await held();
  await fire(page, "pointerup");
  await key(helmet, "Enter");
  assert.equal((await fire(helmet, "click", { detail: 0 })).defaultPrevented, false);
});

test("a short press, a swipe over the helmet and a hold anywhere else open nothing", async (t) => {
  const { fire, held, helmet, page, screen } = await home(t);
  const other = page.querySelectorAll("a")[1]!;
  for (const [target, type, fields] of [
    [helmet, "pointerup", {}], [helmet, "pointercancel", {}], [helmet, "pointermove", { clientY: 40 }], [other, "pointermove", {}],
  ] as const) {
    await fire(target, "pointerdown");
    await fire(target, type, fields);
    await held();
    assert.equal((await fire(target, "click")).defaultPrevented, false, type);
  }
  assert.equal(screen(), null);
});

test("Back while the board loads stays on Home, and nothing opens after it", async (t) => {
  const { key, opened, page, screen } = await home(t);
  const { promise, resolve } = Promise.withResolvers<void>();
  file.arrives = promise;
  await key(page);
  assert.equal(onTop(), true, "Back has something to take away from the press on");
  window.history.back();
  await waitFor(() => !onTop(), "the step back");
  await act(async () => {
    resolve();
    await import(file.url);
  });
  assert.equal(screen(), null);
  await key(page);
  await opened();
});

test("a finger that the phone takes away while the board loads opens nothing: no lift made a step for Back", async (t) => {
  const { fire, held, helmet, screen } = await home(t);
  activation.isActive = false;
  t.after(() => { activation.isActive = true; });
  const holdAndLose = async (isPrimary: boolean) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    file.arrives = promise;
    await fire(helmet, "pointerdown");
    await held();
    await fire(helmet, "pointercancel", { isPrimary });
    await act(async () => {
      resolve();
      await import(file.url);
    });
    return screen();
  };
  assert.equal(await holdAndLose(true), null);
  assert.notEqual(await holdAndLose(false), null, "it was another finger");
  assert.equal(onTop(), false, "Safari's Back would pass over a step made now");
  await fire(helmet, "pointerup");
  assert.equal(onTop(), true);
});

test("a board that does not load says so, leaves Home where it was, and can be asked for again", async (t) => {
  const { key, opened, page, screen } = await home(t);
  file.arrives = Promise.reject(new Error("offline"));
  await key(page);
  await waitFor(() => toast.getToasts().some(({ id }) => id === "board"), "why nothing opened");
  await waitFor(() => !onTop(), "the step back");
  assert.equal(screen(), null);
  file.arrives = Promise.resolve();
  await key(page);
  await opened();
});

test("the helmet is a plain link again, to drag and to preview, once Home is left", async (t) => {
  const { leave } = await home(t);
  const opensBoard = () => document.documentElement.hasAttribute("data-opens-board");
  assert.equal(opensBoard(), true);
  await leave();
  assert.equal(opensBoard(), false);
});
