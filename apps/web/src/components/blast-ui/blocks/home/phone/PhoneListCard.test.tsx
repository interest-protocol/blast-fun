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

test("hydrating a remembered lane drops the shift, then scrolls there at once; a later pick scrolls smoothly", async () => {
  const width = 358;
  const html = renderToString(<PhoneListCard heading="Launches" page={2} pages={pages} view="grid" />);
  assert.match(html, /data-start="2"/);
  const dom = new JSDOM(`<div id="mount">${html}</div>`, { url: "https://blast.test" });
  const { window } = dom;
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
  const scrolls: { left: number; shifted: boolean; smooth: boolean }[] = [];
  const positions = new WeakMap<object, number>();
  Object.defineProperty(window.HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });
  Object.defineProperty(window.HTMLElement.prototype, "scrollLeft", {
    configurable: true,
    get() { return positions.get(this) ?? 0; },
    set(left: number) { scrolls.push({ left, shifted: this.hasAttribute("data-start"), smooth: false }); positions.set(this, left); },
  });
  window.HTMLElement.prototype.scrollTo = function scrollTo(this: HTMLElement, options?: ScrollToOptions | number) {
    const left = typeof options === "object" ? options.left ?? 0 : 0;
    scrolls.push({ left, shifted: this.hasAttribute("data-start"), smooth: typeof options === "object" && options.behavior === "smooth" });
    positions.set(this, left);
  } as typeof window.HTMLElement.prototype.scrollTo;
  const mount = window.document.getElementById("mount")!;
  let root: ReturnType<typeof hydrateRoot> | null = null;
  const errors: unknown[] = [];
  await act(async () => {
    root = hydrateRoot(mount, <PhoneListCard heading="Launches" page={2} pages={pages} view="grid" />, { onRecoverableError: (error) => errors.push(error) });
  });
  try {
    assert.deepEqual(errors, [], "hydration matches the server's paint");
    const pager = mount.querySelector(".ln-pg")!;
    assert.equal(pager.hasAttribute("data-start"), false, "the shift is gone once placed");
    assert.deepEqual(scrolls, [{ left: 2 * width, shifted: false, smooth: false }], "one instant scroll, after the shift was dropped");
    await act(async () => root!.render(<PhoneListCard heading="Launches" page={0} pages={pages} view="grid" />));
    assert.deepEqual(scrolls.at(-1), { left: 0, shifted: false, smooth: true });
  } finally {
    await act(async () => root?.unmount());
    window.close();
  }
});
