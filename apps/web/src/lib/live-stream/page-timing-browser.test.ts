import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";

import { commitPageView, startPageTransition } from "./page-timing-browser";
import { type PageTiming, timedPage } from "./page-timing";

test("tracks first-viewport readiness and reports one sample per committed visible view", (t) => {
  const { window } = new JSDOM(`<main data-timed-page="home">
    <div id="first" data-timing-state="pending" data-timing-as-of="1000">Held value</div>
    <div id="offscreen" data-timing-state="pending">Loading</div>
    <div id="inactive" aria-hidden="true" data-timing-state="pending">Loading</div>
  </main>`, { pretendToBeVisual: true, url: "https://blast.test/" });
  t.after(() => window.close());
  let interactions: { startTime: number; duration: number; interactionId: number }[] = [];
  class EventObserver {
    static supportedEntryTypes = ["event"];
    observe() {}
    takeRecords() { return interactions.splice(0); }
    disconnect() {}
  }
  const globals = {
    window,
    document: window.document,
    HTMLElement: window.HTMLElement,
    HTMLTemplateElement: window.HTMLTemplateElement,
    MutationObserver: window.MutationObserver,
    PerformanceObserver: EventObserver,
  };
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
  }
  type Report = PageTiming;
  const reports: Report[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    sendBeacon: (path: string, body: string) => {
      assert.equal(path, "/api/launchpad/market/timing");
      reports.push(JSON.parse(body));
      return true;
    },
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "navigator", previous); else Reflect.deleteProperty(globalThis, "navigator"); });
  let nextFrame: ((now: number) => void) | undefined;
  t.mock.method(window, "requestAnimationFrame", (run: (now: number) => void) => { nextFrame = run; return 1; });
  t.mock.method(window, "cancelAnimationFrame", () => { nextFrame = undefined; });
  t.mock.method(performance, "now", () => 123);
  t.mock.method(Date, "now", () => 1700);
  const paint = () => { const frame = nextFrame; nextFrame = undefined; frame?.(123); };
  const box = new window.DOMRect(0, 10, 300, 80);
  for (const element of window.document.querySelectorAll<HTMLElement>("main, main > div")) {
    t.mock.method(element, "getClientRects", () => Object.assign([box], { item: (index: number) => index === 0 ? box : null }));
    t.mock.method(element, "getBoundingClientRect", () => element.id === "offscreen" ? new window.DOMRect(0, 3000, 300, 80) : box);
  }
  const first = window.document.querySelector<HTMLElement>("#first")!;

  commitPageView("/", () => { throw new Error("terminal-only Home must not sample"); });
  commitPageView("/unmeasured");
  window.document.documentElement.dataset.socialHome = "";
  startPageTransition("/", 0);
  commitPageView("/", () => 0);
  paint();
  interactions = [
    { startTime: 115, duration: 900, interactionId: 1 },
    { startTime: 125, duration: 32, interactionId: 2 },
    { startTime: 130, duration: 80, interactionId: 2 },
    { startTime: 140, duration: 300, interactionId: 0 },
  ];
  first.dataset.timingState = "settled";
  window.dispatchEvent(new window.Event("pagehide"));
  assert.deepEqual(reports, [{ page: "home", ready_ms: null, worst_age_ms: 700, interaction_ms: 80 }]);

  startPageTransition("/feed", 20);
  // A cancelled intent followed by another route must never emit a visit for the cancelled page.
  startPageTransition("/coin/asset", 25);
  const root = window.document.querySelector("main")!;
  root.setAttribute("data-timed-page", "coin");
  first.removeAttribute("data-timing-as-of");
  commitPageView("/presale/asset", () => 0);
  paint();
  commitPageView("/presale/asset", () => { throw new Error("query-only navigation must not resample"); });
  window.dispatchEvent(new window.Event("pagehide"));
  window.dispatchEvent(new window.Event("pagehide"));
  assert.deepEqual(reports[1], { page: "coin", ready_ms: 98, worst_age_ms: null, interaction_ms: null });
  assert.equal(reports.length, 2);

  startPageTransition("/coin/sampled-out", 88);
  commitPageView("/coin/sampled-out", () => 0.1);
  window.dispatchEvent(new window.Event("pagehide"));
  assert.equal(reports.length, 2);

  root.setAttribute("data-timed-page", "home");
  first.dataset.timingAsOf = "1000";
  first.dataset.timingMaxAgeMs = "500";
  commitPageView("/feed", () => 0);
  paint();
  window.dispatchEvent(new window.Event("pagehide"));
  assert.deepEqual(reports[2], { page: "home", ready_ms: null, worst_age_ms: 700, interaction_ms: null });
  assert.equal(timedPage("/presale/allowlists/new"), null);
});
