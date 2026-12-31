import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useScrollAway } = await import("./use-scroll-away.ts");

Object.defineProperty(document.documentElement, "scrollHeight", { value: 4_000, configurable: true });
window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
globalThis.requestAnimationFrame = ((run: () => void) => { run(); return 0; }) as typeof requestAnimationFrame;

async function open(t: TestContext, part: Parameters<typeof useScrollAway>[0]) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
  const root = createRoot(document.createElement("div"));
  function Page() { useScrollAway(part); return null; }
  await act(async () => root.render(<Page />));
  t.after(() => act(async () => root.unmount()));
  const to = (y: number) => {
    (window as unknown as { scrollY: number }).scrollY = y;
    window.dispatchEvent(testEvent("scroll", {}));
  };
  const finger = (type: string, down: boolean) => window.dispatchEvent(testEvent(type, { touches: down ? [{}] : [] }));
  return { to, finger, rest: () => t.mock.timers.tick(200), state: () => document.documentElement.dataset[part] ?? null, close: () => act(async () => root.unmount()) };
}

test("Home's top goes with a scroll down, comes back on a small scroll up and stays away at the end of the page", async (t) => {
  const { to, finger, state, close } = await open(t, "homeTop");
  finger("touchstart", true);
  to(40);
  assert.equal(state(), "away");
  to(4_000 - window.innerHeight);
  assert.equal(state(), "away");
  to(3_000);
  assert.equal(state(), null);
  to(3_060);
  assert.equal(state(), "away");
  await close();
  assert.equal(state(), null, "the next page starts with its own top");
});

test("only a hand moves Home's top: rows that arrive or load leave it as it is", async (t) => {
  const { to, finger, rest, state } = await open(t, "homeTop");
  to(200);
  assert.equal(state(), null, "nobody scrolled");
  finger("touchstart", true);
  rest();
  to(260);
  assert.equal(state(), "away", "a finger that waits is still down");
  finger("touchend", false);
  to(320);
  rest();
  to(120);
  assert.equal(state(), "away", "the page moved by itself after the glide came to rest");
  to(0);
  assert.equal(state(), null, "the top of the page always has it, as when the status bar is pressed");
});

test("the tab bar of a long page returns near its head and at its end", async (t) => {
  const { to, state } = await open(t, "tabbar");
  to(60);
  assert.equal(state(), null);
  to(200);
  assert.equal(state(), "hidden");
  to(4_000 - window.innerHeight);
  assert.equal(state(), null);
});
