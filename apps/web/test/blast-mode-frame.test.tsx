import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import clsx from "clsx";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createStore } from "zustand/vanilla";

import type { BlastModeBarProps } from "../src/components/blast-ui/blocks/home/desktop/BlastModeBar.tsx";
import type { Round, Rounds } from "../src/components/blast-ui/blocks/home/desktop/blast-mode-rounds.ts";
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
  const [off, on] = [<div className={dock.dock} data-place="" data-shell-dock="" key="dock" />, <Bar amount="1000" key="bar" pay="USDC" />].map((bar) => renderToStaticMarkup(<div className={shell.shell}><main className={shell.main}>
    {bar}
    <section aria-label="Notifications"><ol className={toasts.toasts} data-sonner-toaster=""><li className={clsx(toasts.toast, toasts.rich)} data-mounted="true" data-sonner-toast="">Bought CAT</li></ol></section>
  </main></div>)) as [string, string];
  for (const css of cssOrders(styles)) for (const width of [761, 1024, 1440, 1728]) {
    await page.setViewportSize({ width, height: 723 });
    const read = async (html: string) => {
      await showMarkup(page, html, css);
      return page.evaluate(() => {
        // The messages stand beside the page, right under the root, which hands them the bar's height.
        document.querySelector("[data-blast-ui]")!.append(document.querySelector('section[aria-label="Notifications"]')!);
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

/** Where the coins stand in the bar, and which of them a press can take out. Run in the page. */
function measureCoins() {
  // Measured once the coins are in: they grow into their places.
  for (const motion of document.getAnimations()) if (motion.effect?.getComputedTiming().endTime !== Infinity) motion.finish();
  const bar = document.querySelector('[aria-label="Blast mode"]')!;
  const box = (element: Element) => element.getBoundingClientRect();
  const shows = (part: Element) => part.checkVisibility({ checkOpacity: true }) && box(part).width > 0;
  const several = [...bar.querySelectorAll("[data-rounds] *")].filter(shows).map(box);
  const sell = shows(bar.querySelector("[data-sell]")!);
  const words = [...bar.querySelectorAll("[data-rounds] [data-end] + *")].some(shows);
  const said = [bar.querySelector('[role="radiogroup"]')!, bar.querySelector("[data-sell]")!].filter(shows).map(box);
  return {
    sell,
    words,
    first: box(bar.querySelector("[data-rounds] [data-end]")!).left,
    last: box(bar.querySelector("[data-rounds] [data-end]")!).right,
    left: Math.min(...several.map(({ left }) => left)) - Math.max(...said.map(({ right }) => right)),
    right: box(bar.querySelector("[aria-keyshortcuts=Escape]")!).left - Math.max(...several.map(({ right }) => right)),
    // A press in the middle, and at the bar's upper and lower edge, hits the coin's own button.
    taken: [...bar.querySelectorAll<HTMLElement>('[aria-label^="Take"]')].filter((button) => {
      const { left, width: wide } = box(button);
      const { top, bottom } = box(bar);
      return [top + 2, (top + bottom) / 2, bottom - 2].every((y) => button.contains(document.elementFromPoint(left + wide / 2, y)));
    }).length,
  };
}

/** The bar with each of the rounds, at every width. */
async function measureRounds({ page, Bar, shell, styles }: NonNullable<Awaited<ReturnType<typeof open>>>, states: Readonly<Record<string, Rounds>>, own: Partial<BlastModeBarProps>) {
  const [css] = cssOrders(styles);
  const seen = [];
  for (const [state, rounds] of Object.entries(states)) {
    await showMarkup(page, renderToStaticMarkup(<div className={shell.shell}><main className={shell.main}><Bar rounds={rounds} {...own} /></main></div>), css!);
    for (const width of [761, 880, 1024, 1140, 1240, 1300, 1440, 1728, 2560]) {
      await page.setViewportSize({ width, height: 723 });
      seen.push({ state, width, gathers: rounds.next?.coins.length ?? 0, ...await page.evaluate(measureCoins) });
    }
  }
  return seen;
}

test("several quick trades stand clear of what the bar says at every width, whatever the balances, and every gathering coin can be taken out", async (t) => {
  const home = await open(t);
  if (!home) return;
  const coins = (state: Round["coins"][number]["state"], count = 3, from = 0) => Array.from({ length: count }, (_, at) => ({ id: from + at, state, side: "buy" as const, coin: `C${from + at}`, symbol: `C${from + at}` }));
  const round = (phase: Round["phase"], of: Round["coins"], walletName: string | null = null): Round => ({ id: of[0]!.id, phase, asks: walletName !== null, walletName, coins: of });
  const asking = (count: number) => round("signing", coins("buying", count), "A Wallet With A Very Long Name");
  const next = (count: number) => round("gathering", coins("waiting", count, 8));
  const three = {
    "3 gathering": { out: null, next: next(3) }, "3 on their way": { out: round("landing", coins("buying")), next: null }, "3 bought": { out: round("done", coins("bought")), next: null },
    "2 of 3 bought": { out: round("done", [...coins("bought", 2), ...coins("not_bought", 1, 2)]), next: null },
  };
  const more = {
    "4 gathering": { out: null, next: next(4) }, "8 gathering": { out: null, next: next(8) }, "8 on their way": { out: asking(8), next: null },
    "12 gathering": { out: null, next: next(12) }, "3 and 2": { out: asking(3), next: next(2) }, "3 and 5": { out: asking(3), next: next(5) }, "8 and 8": { out: asking(8), next: next(8) }, "8 and 12": { out: asking(8), next: next(12) },
  };
  const large = { amount: "123456.25", balances: { SUI: "123,456.78", USDC: "1,234,567.89" } };
  // Only below this width, or beyond eight, may the first of many be counted: "+5" and the last three.
  for (const [own, small] of [[{}, 1024], [large, 1240]] as const) {
    const seen = await measureRounds(home, { ...three, ...more }, own);
    assert.deepEqual(seen.filter(({ left, right }) => left < 4 || right < 4), [], "nothing stands over anything else");
    assert.deepEqual(seen.filter(({ taken, gathers, width }) => taken !== gathers && !(taken === 3 && (gathers > 8 || width < small && gathers > 4))), [], "every gathering coin can be taken out, of more than eight the last three");
    const moved = (place: "first" | "last", of: typeof seen) => of.filter((here) => of.some((other) => other.width === here.width && Math.abs(other[place] - here[place]) > .5));
    assert.deepEqual(moved("first", seen.filter(({ state }) => state in three)), [], "nothing moves from the first press to the check");
    const [withWords, without] = [true, false].map((words) => seen.filter((row) => row.state.endsWith("gathering") && row.words === words));
    assert.deepEqual([...moved("last", withWords!), ...moved("last", without!)], [], "a coin more grows the row to the left, and moves it once at most: where the words go");
    assert.deepEqual(withWords!.filter(({ width, gathers }) => without!.some((row) => row.width === width && row.gathers < gathers)), [], "words that went do not come back with a coin more");
    if (own !== large) assert.deepEqual(seen.filter(({ sell, state, width }) => !sell && width >= 1240 && (state in three || ["4 gathering", "3 and 2", "8 on their way"].includes(state))), [], "up to five pictures leave Sell where it is");
  }
});
