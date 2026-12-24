import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";

import { APP_HOME_COLUMNS } from "@blast/core/modules/social/contracts/app-home.ts";

import { PhoneListCard } from "./PhoneListCard.tsx";

const pages = APP_HOME_COLUMNS.map((column) => ({ key: column, label: column, rows: <p>{column} rows</p> }));

test("the stylesheet shifts the pager to every lane after the first (the server's paint of a remembered lane)", () => {
  // The CSP drops inline styles from server HTML, so each lane needs its own rule; a new lane needs a new rule.
  const css = readFileSync(new URL("./PhoneListCard.module.css", import.meta.url), "utf8");
  for (let page = 1; page < APP_HOME_COLUMNS.length; page += 1) {
    assert.match(css, new RegExp(`\\.pager\\[data-start="${page}"\\] > \\* \\{\\s*transform: translateX\\(-${page}00%\\);`), `lane ${page}`);
  }
  assert.doesNotMatch(css, new RegExp(`data-start="${APP_HOME_COLUMNS.length}"`), "no rule past the last lane");
});

const WIDTH = 358;

/** The card hydrated on `page` in a 358 px pager that records its scrolls; `scroll` moves it as the browser would. */
async function mountCard(page: number, onPage?: (page: number) => void) {
  const card = (shown: number) => <PhoneListCard heading="Launches" onPage={onPage} page={shown} pages={pages} view="grid" />;
  const dom = new JSDOM(`<div id="mount">${renderToString(card(page))}</div>`, { url: "https://blast.test" });
  const { window } = dom;
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
  const scrolls: { left: number; shifted: boolean; smooth: boolean }[] = [];
  let position = 0;
  Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get: () => WIDTH });
  Object.defineProperty(window.HTMLElement.prototype, "scrollLeft", {
    configurable: true,
    get: () => position,
    set(left: number) { scrolls.push({ left, shifted: this.hasAttribute("data-start"), smooth: false }); position = left; },
  });
  // A smooth scroll only starts here: the test says how far it has come.
  window.HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: ScrollToOptions | number) {
    const { left = 0, behavior } = typeof options === "object" ? options : {};
    scrolls.push({ left, shifted: this.hasAttribute("data-start"), smooth: behavior === "smooth" });
  } as typeof window.HTMLElement.prototype.scrollTo;
  const mount = window.document.getElementById("mount")!;
  const painted = mount.querySelector(".ln-pg")!.getAttribute("data-start");
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(mount, card(page), { onRecoverableError: (error) => errors.push(error) }); });
  const pager = mount.querySelector(".ln-pg")!;
  return {
    errors, painted, pager, scrolls,
    show: (next: number) => act(async () => root.render(card(next))),
    scroll: (at: number) => act(async () => { position = at * WIDTH; pager.dispatchEvent(new window.Event("scroll")); }),
    touch: () => act(async () => { pager.dispatchEvent(new window.Event("pointerdown", { bubbles: true })); }),
    async close() {
      await act(async () => root.unmount());
      window.close();
    },
  };
}

test("hydrating a remembered lane drops the shift, then scrolls there at once; a later pick scrolls smoothly", async () => {
  const card = await mountCard(2);
  try {
    assert.equal(card.painted, "2");
    assert.deepEqual(card.errors, [], "hydration matches the server's paint");
    assert.equal(card.pager.hasAttribute("data-start"), false, "the shift is gone once placed");
    assert.deepEqual(card.scrolls, [{ left: 2 * WIDTH, shifted: false, smooth: false }], "one instant scroll, after the shift was dropped");
    await card.show(0);
    assert.deepEqual(card.scrolls.at(-1), { left: 0, shifted: false, smooth: true });
  } finally {
    await card.close();
  }
});

test("a tapped lane stands until the pager arrives or a finger takes it; a swipe picks the lane it rests on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const picked: number[] = [];
  const card = await mountCard(0, (page) => picked.push(page));
  // Longer than the pause that counts as rest.
  const pause = () => act(async () => t.mock.timers.tick(200));
  const jump = (page: number) => ({ left: page * WIDTH, shifted: false, smooth: false });
  try {
    // A slow phone: the pager has hardly left New when the next frame is late.
    await card.show(1);
    await card.scroll(0.005);
    await pause();
    assert.deepEqual(picked, [], "the tapped lane jumped back");
    assert.deepEqual(card.scrolls.at(-1), jump(1), "the pager goes to the tapped lane at once");
    await card.scroll(1);
    await pause();

    // The trip is over once it arrives: a later move picks its lane, with no finger or wheel seen.
    await card.scroll(2);
    await pause();
    assert.deepEqual(picked.splice(0), [2], "the trip outlived its arrival");
    await card.show(2);
    await card.show(1);
    await card.scroll(1);
    await pause();

    // Another tap before the first trip counts as over, then a late frame on the lane just left.
    await card.show(2);
    await card.scroll(1.4);
    await card.show(0);
    await card.scroll(1.01);
    await pause();
    assert.deepEqual(picked, [], "a lane passed on the way was picked");
    assert.deepEqual(card.scrolls.at(-1), jump(0));
    await card.scroll(0);
    await card.show(1);
    await pause();
    await card.scroll(0.005);
    await pause();
    assert.deepEqual(picked, [], "the rest before the tap ended its trip");

    // A finger grabs the pager on its way and puts it back on New.
    await card.scroll(0.6);
    await card.touch();
    await card.scroll(0);
    await pause();
    assert.deepEqual(picked, [0], "the finger's lane was not picked");
    await card.show(0);

    // Back to New before the first step: the pager stands there already, and the trip must still stop.
    await card.show(2);
    await card.show(0);
    assert.deepEqual(card.scrolls.at(-1), jump(0), "the trip to Graduated went on");

    // One swipe that rests just short of Bonding, then turns back with the finger still down.
    await card.touch();
    await card.scroll(0.986);
    await pause();
    assert.deepEqual(picked.splice(0), [0, 1]);
    await card.show(1);
    await card.scroll(0);
    await pause();
    assert.deepEqual(picked, [0], "following the finger counted as a tap");
    await card.show(0);

    // A plain swipe, with no tap before it.
    await card.touch();
    await card.scroll(0.5);
    await pause();
    assert.deepEqual(picked, [0], "a lane was picked between two pages");
    await card.scroll(1);
    await pause();
    assert.deepEqual(picked, [0, 1]);
  } finally {
    await card.close();
  }
});
