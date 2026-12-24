import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import clsx from "clsx";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createStore } from "zustand/vanilla";

import type { Round } from "../src/components/social/trade/trade-rounds.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

/** One load for the file: a module gives its sheet up once. */
const loaded = withStyles(() => Promise.all([
  import("../src/components/blast-ui/blocks/home/desktop/BlastModeBar.tsx"),
  import("../src/components/blast-ui/AppShell.module.css"),
  import("../src/components/blast-ui/Toasts.module.css"),
  import("../src/components/blast-ui/HomeDock.module.css"),
  import("../src/components/blast-ui/kit/KitPopover.tsx"),
]));

type Loaded = Awaited<typeof loaded>["parts"];

/** The bar as Home draws it. */
function barOf([{ BlastModeBar }, , , , { useKitPopoverTrigger }]: Loaded) {
  const none = () => {};
  const still = { aim: createStore(() => null), news: createStore(() => null) };
  return function Bar(over: Partial<ComponentProps<typeof BlastModeBar>>) {
    const presetTrigger = useKitPopoverTrigger();
    return <BlastModeBar {...still} amount="2" balances={{ SUI: "4.2", USDC: "2.36" }}
      draft={null} onAmount={none} onDraft={none} onExit={none} onPay={none} onTakeOut={none} pay="SUI" presetTrigger={presetTrigger} rounds={{ out: null, next: null }} wallet="" {...over} />;
  };
}

async function open(t: TestContext) {
  const browser = await openChrome(t);
  if (!browser) return null;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  const { parts, styles } = await loaded;
  const [, { default: shell }, { default: toasts }, { default: dock }] = parts;
  return { page, Bar: barOf(parts), shell, toasts, dock, styles };
}

test("Blast mode's frame is one closed line round the whole window, over the header and the menu, and takes no press from them", async (t) => {
  const home = await open(t);
  if (!home) return;
  const { page, Bar, shell, styles } = home;
  const html = renderToStaticMarkup(<div className={shell.shell}>
    <nav className={shell.rail}><button type="button">Menu</button></nav>
    <div className={shell.deskHeader}><header className="bar"><button type="button">Account</button></header></div>
    <main className={shell.main}><Bar /></main>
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
      const frame = document.querySelector<HTMLElement>("main > [aria-hidden]")!;
      frame.style.pointerEvents = "auto";
      // The room kept for the scrollbar is no part of the page.
      const [right, bottom] = [document.body.getBoundingClientRect().right, innerHeight];
      const { left, top, right: end, bottom: foot } = frame.getBoundingClientRect();
      const whole = left > 0 && top > 0 && end < right && foot < bottom;
      // The middle of the line: on each side, and halfway round each corner.
      const sides = [[right / 2, 5], [right - 5, bottom / 2], [right / 2, bottom - 5], [5, bottom / 2]];
      const corners = [[11, 11], [right - 11, 11], [right - 11, bottom - 11], [11, bottom - 11]];
      return { reached, whole, line: [...sides, ...corners].map(([x, y]) => frame.contains(at(x!, y!))) };
    });
    assert.deepEqual(seen, { reached: [true, true], whole: true, line: Array(8).fill(true) }, `${width}px`);
  }
});

test("the bar takes the dock's own place, so nothing moves when the mode begins or ends, and a message stands right above either", async (t) => {
  const home = await open(t);
  if (!home) return;
  const { page, Bar, shell, toasts, dock, styles } = home;
  const [off, on] = [<div className={clsx(dock.place, dock.dock)} data-place="" data-shell-dock="" key="dock" />, <Bar amount="1000" key="bar" pay="USDC" />].map((bar) => renderToStaticMarkup(<div className={shell.shell}><main className={shell.main}>
    {bar}
    <ol className={toasts.toasts} data-sonner-toaster=""><li className={clsx(toasts.toast, toasts.rich)} data-mounted="true" data-sonner-toast="">Bought CAT</li></ol>
  </main></div>)) as [string, string];
  for (const css of cssOrders(styles)) for (const width of [761, 1024, 1440, 1728]) {
    await page.setViewportSize({ width, height: 723 });
    const read = async (html: string) => {
      await showMarkup(page, html, css);
      return page.evaluate(() => {
        const box = (selector: string) => {
          const { left, top, right, bottom } = document.querySelector(selector)!.getBoundingClientRect();
          return { left, top, right, bottom };
        };
        // The room kept for the scrollbar is no part of the page.
        return { bar: box("[data-shell-dock]"), message: box("[data-sonner-toast]"), corner: document.body.getBoundingClientRect().right };
      });
    };
    const mode = await read(on);
    assert.deepEqual(mode, await read(off), `${width}px`);
    assert.ok(mode.bar.top - mode.message.bottom >= 8, `${width}px: the message is above the bar`);
    assert.equal(mode.corner - mode.message.right, 16, `${width}px`);
    assert.equal(mode.bar.bottom - mode.bar.top, 52, `${width}px`);
  }
});

test("every part of the bar has its room at every width, whatever the amount and the balances", async (t) => {
  const home = await open(t);
  if (!home) return;
  const { page, Bar, shell, styles } = home;
  const [css] = cssOrders(styles);
  for (const [amount, balances] of [["2", { SUI: "4.2", USDC: "2.36" }], ["123456.25", { SUI: "123,456.78", USDC: "1,234,567.89" }]] as const) {
    const html = renderToStaticMarkup(<div className={shell.shell}><main className={shell.main}><Bar amount={amount} balances={balances} /></main></div>);
    for (const width of amount === "2" ? [761, 800, 880, 960, 1140, 1280, 1536, 2560] : [1140, 1280, 1536, 2560]) {
      await page.setViewportSize({ width, height: 723 });
      await showMarkup(page, html, css!);
      const seen = await page.evaluate(() => {
        const bar = document.querySelector('[aria-label="Blast mode"]')!;
        const { left, right } = bar.getBoundingClientRect();
        const parts = [...bar.querySelectorAll("b, button, input, svg, img")].filter((part) => part.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
          .filter((part) => ![...bar.querySelectorAll("button")].some((button) => button !== part && button.contains(part)))
          .map((part) => part.getBoundingClientRect()).filter((box) => box.width > 1).sort((a, b) => a.left - b.left);
        return {
          inside: parts.every((box) => box.left >= left + 8 && box.right <= right - 8),
          apart: parts.every((box, at) => at === 0 || box.left >= parts[at - 1]!.right - .5 || box.left >= parts[at - 1]!.left && box.right <= parts[at - 1]!.right + .5),
          chosen: [...bar.querySelectorAll('[aria-checked="true"] [data-balance]')].every((balance) => balance.checkVisibility()),
          exit: [...bar.querySelectorAll("button")].at(-1)!.getBoundingClientRect().width > 60,
        };
      });
      assert.deepEqual(seen, { inside: true, apart: true, chosen: true, exit: true }, `${amount} at ${width}px`);
    }
  }
});

test("several quick buys stand still from the first press to the check, clear of what the bar says, and each answers over the bar's height", async (t) => {
  const home = await open(t);
  if (!home) return;
  const { page, Bar, shell, styles } = home;
  const [css] = cssOrders(styles);
  const coins = (state: Round["coins"][number]["state"], count = 3, from = 0) => Array.from({ length: count }, (_, at) => ({ id: from + at, state, side: "buy" as const, coin: `C${from + at}`, symbol: `C${from + at}`, amount: "2 SUI" }));
  const round = (phase: Round["phase"], of: Round["coins"], walletName: string | null = null): Round => ({ id: of[0]!.id, phase, asks: walletName !== null, walletName, coins: of });
  const states = {
    gathering: { out: null, next: round("gathering", coins("waiting")) },
    buying: { out: round("landing", coins("buying")), next: null },
    bought: { out: round("done", coins("bought")), next: null },
    partly: { out: round("done", [...coins("bought", 2), ...coins("not_bought", 1, 2)]), next: null },
    fullest: { out: round("signing", coins("buying", 8), "A Wallet With A Very Long Name"), next: round("gathering", coins("waiting", 8, 8)) },
  };
  for (const width of [880, 1024, 1140, 1240, 1280, 1378, 1440, 1728, 2560]) {
    await page.setViewportSize({ width, height: 723 });
    const lefts: number[] = [];
    for (const [state, rounds] of Object.entries(states)) {
      const large = state === "fullest" && width >= 1280;
      await showMarkup(page, renderToStaticMarkup(<div className={shell.shell}><main className={shell.main}><Bar rounds={rounds} {...large ? { amount: "123456.25", balances: { SUI: "123,456.78", USDC: "1,234,567.89" } } : {}} /></main></div>), css!);
      const seen = await page.evaluate(() => {
        const bar = document.querySelector('[aria-label="Blast mode"]')!;
        const box = (element: Element) => element.getBoundingClientRect();
        const several = [...bar.querySelectorAll("[data-rounds] *")].filter((part) => part.checkVisibility() && box(part).width > 0).map(box);
        const [first] = bar.querySelectorAll("[data-rounds] [data-end]");
        const taken = [...bar.querySelectorAll<HTMLElement>('[aria-label^="Take"]')].filter((button) => button.checkVisibility());
        return {
          left: Math.min(...several.map(({ left }) => left)), coins: box(first!).left,
          free: box(bar.querySelector("[data-sell]")!).right, exit: box(bar.querySelector("[aria-keyshortcuts=Escape]")!).left, right: Math.max(...several.map(({ right }) => right)),
          taken: taken.every((button) => {
            const { left, width: wide } = box(button);
            return [box(bar).top + 2, box(bar).bottom - 2].every((y) => button.contains(document.elementFromPoint(left + wide / 2, y)));
          }),
        };
      });
      const at = `${state} at ${width}px`;
      assert.ok(seen.left >= seen.free + 4, `${at}: ${seen.left} over ${seen.free}`);
      assert.ok(seen.right <= seen.exit - 4, at);
      assert.ok(seen.taken, at);
      if (state !== "fullest") lefts.push(seen.coins);
    }
    assert.equal(new Set(lefts).size, 1, `${width}px: ${lefts}`);
  }
});
