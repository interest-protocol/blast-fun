import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import clsx from "clsx";
import { renderToStaticMarkup } from "react-dom/server";
import { createStore } from "zustand/vanilla";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

/** One load for the file: a module gives its sheet up once. */
const loaded = withStyles(() => Promise.all([
  import("../src/components/blast-ui/blocks/home/desktop/BuyMode.tsx"),
  import("../src/components/blast-ui/AppShell.module.css"),
  import("../src/components/blast-ui/Toasts.module.css"),
]));

async function open(t: TestContext) {
  const browser = await openChrome(t);
  if (!browser) return null;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  const { parts: [{ BuyModeBar }, { default: shell }, { default: toasts }], styles } = await loaded;
  return { page, BuyModeBar, shell, toasts, styles };
}

test("Blast mode's frame is one closed line round the whole window, over the header and the menu, and takes no press from them", async (t) => {
  const home = await open(t);
  if (!home) return;
  const { page, BuyModeBar, shell, styles } = home;
  const html = renderToStaticMarkup(<div className={shell.shell}>
    <nav className={shell.rail}><button type="button">Menu</button></nav>
    <div className={shell.deskHeader}><header className="bar"><button type="button">Account</button></header></div>
    <main className={shell.main}><BuyModeBar amount="2" coin="SUI" news={createStore(() => null)} on wallet="" onExit={() => {}} /></main>
  </div>);
  for (const css of cssOrders(styles)) for (const width of [761, 1280, 1440, 1728, 2560]) {
    await page.setViewportSize({ width, height: 800 });
    await showMarkup(page, html, css);
    const seen = await page.evaluate(() => {
      const at = (x: number, y: number) => document.elementFromPoint(x, y);
      const reached = [...document.querySelectorAll("nav button, header button")].map((button) => {
        const { left, top, width: wide, height } = button.getBoundingClientRect();
        return at(left + wide / 2, top + height / 2) === button;
      });
      // The frame lets every press through, so it is asked for only while it does not.
      const frame = [...document.querySelectorAll<HTMLElement>("main > [aria-hidden]")].at(-1)!;
      frame.style.pointerEvents = "auto";
      // The room kept for the scrollbar is no part of the page.
      const [right, bottom] = [document.body.getBoundingClientRect().right, innerHeight];
      const { left, top, right: end, bottom: foot } = frame.getBoundingClientRect();
      const whole = left > 0 && top > 0 && end < right && foot < bottom;
      // The middle of the line: on each side, and halfway round each corner.
      const sides = [[right / 2, 5], [right - 5, bottom / 2], [right / 2, bottom - 5], [5, bottom / 2]];
      const corners = [[12, 12], [right - 12, 12], [right - 12, bottom - 12], [12, bottom - 12]];
      return { reached, whole, line: [...sides, ...corners].map(([x, y]) => at(x!, y!) === frame) };
    });
    assert.deepEqual(seen, { reached: [true, true], whole: true, line: Array(8).fill(true) }, `${width}px`);
  }
});

test("the message about an own trade stands in the bottom right corner and never on Blast mode's bar, however long its words", async (t) => {
  const home = await open(t);
  if (!home) return;
  const { page, BuyModeBar, shell, toasts, styles } = home;
  const markup = renderToStaticMarkup(<div className={shell.shell}><main className={shell.main}>
    <div data-shell-dock="" />
    <BuyModeBar amount="1000" coin="USDC" news={createStore(() => null)} on wallet="" onExit={() => {}} />
    <ol className={toasts.toasts} data-sonner-toaster=""><li className={clsx(toasts.toast, toasts.rich)} data-mounted="true" data-sonner-toast="">Bought CAT</li></ol>
  </main></div>);
  // The server does not know the computer, so the page starts with the shorter words.
  const mac = markup.replace("<b>Right click</b>", "<b>Two fingers</b> or <b>Control + click</b>");
  assert.notEqual(mac, markup);
  const lifted: number[] = [];
  for (const css of cssOrders(styles)) for (const width of [761, 1024, 1280, 1439, 1440, 1470, 1728]) {
    await page.setViewportSize({ width, height: 723 });
    await showMarkup(page, mac, css);
    const seen = await page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const read = () => ({ bar: box('[aria-label="Blast mode"]'), message: box("[data-sonner-toast]") });
      document.documentElement.setAttribute("data-buy-mode", "");
      const { bar, message } = read();
      document.documentElement.removeAttribute("data-buy-mode");
      const off = read().message;
      return {
        apart: message.left - bar.right >= 8 || bar.top - message.bottom >= 8,
        inside: bar.left >= 0 && bar.right <= innerWidth,
        // The room kept for the scrollbar is no part of the page.
        corner: document.body.getBoundingClientRect().right - message.right,
        lift: off.bottom - message.bottom,
      };
    });
    assert.deepEqual({ apart: seen.apart, inside: seen.inside, corner: seen.corner }, { apart: true, inside: true, corner: 16 }, `${width}px`);
    if (seen.lift) lifted.push(width);
  }
  assert.deepEqual([...new Set(lifted)], [761, 1024, 1280, 1439], "from 1440 px it is the same place with the mode on or off");
});
