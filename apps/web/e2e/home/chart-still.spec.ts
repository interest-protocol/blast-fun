import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Page } from "playwright-core";

import { COINS, openHome, stub, type Frame } from "../lib/home.ts";
import { FIXTURE_DEPLOYMENT } from "../stub/coin-fixtures.ts";

/*
 * Pressing a mark opens a card on top of the chart, and nothing under it moves (Jose, 2026-12-25): no candle, no
 * scale, no plot and no page. The same holds when marks come and go.
 */
const path = `/coin/${encodeURIComponent(COINS.AUG!.coinType)}?range=all&interval=1h`;
const wallet = (index: number) => `0x${(index + 1).toString(16).padStart(64, "0")}`;
/** Someone the viewer follows. */
const FRIEND = wallet(7);

async function openBusyCoin(t: TestContext, frame: Frame) {
  const home = await openHome(t, { frame, path: "/", signedIn: true, reducedMotion: true, storage: { "blast.coin-chart.wallet-tags": "shown", "blast.coin-chart.following": "shown", "blast.coin-chart.own-trades": "shown" } });
  const { page } = home;
  await stub.busyChart("AUG");
  await page.route("**/api/social/me/following/wallets", (route) => route.fulfill({ json: { wallets: [FRIEND], people: [] } }));
  // The stub's live line names another deployment than its coin page expects, and the page drops what a stranger sends.
  await page.routeWebSocket(/\/v1\/socket/, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => socket.send(typeof message === "string" ? message.replaceAll("a".repeat(64), FIXTURE_DEPLOYMENT) : message));
  });
  await page.goto(path, { waitUntil: "load" });
  await page.locator("[data-kline-plot][data-timing-state=settled] canvas").first().waitFor({ timeout: 30_000 });
  await page.locator("[data-traders]").nth(2).waitFor({ timeout: 30_000 });
  return home;
}

/**
 * Where the chart stands: the px of its first, highest and last candle, its visible bars, the prices at the plot's top
 * and foot, the plot's box and every scroll position over it. `nudge` first moves the chart that many px.
 */
const chartPlace = (page: Page, nudge = 0) => page.evaluate(async (by) => {
  const frames = (count: number) => new Promise<void>((done) => {
    const next = (left: number) => left ? requestAnimationFrame(() => next(left - 1)) : done();
    next(count);
  });
  await frames(4);
  const plot = document.querySelector<HTMLElement>("[data-kline-plot]")!;
  type Point = { timestamp?: number; value: number };
  type Drawn = {
    convertToPixel(points: Point[], at: object): { x?: number; y?: number }[]; convertFromPixel(points: object[], at: object): { value?: number }[];
    getDataList(): { timestamp: number; high: number; low: number }[]; getVisibleRange(): object; getBarSpace(): object; scrollByDistance(px: number): void;
  };
  type Fiber = { return: Fiber | null; memoizedState: unknown };
  type Hook = { memoizedState?: { current?: Partial<Drawn> | null } | null; next?: Hook | null };
  // The chart draws on a canvas and hands its instance to nobody, so it is read from the component that holds it.
  const find = () => {
    const key = Object.keys(plot).find((name) => name.startsWith("__reactFiber$"))!;
    for (let fiber: Fiber | null = (plot as unknown as Record<string, Fiber>)[key]!; fiber; fiber = fiber.return) {
      for (let hook = fiber.memoizedState as Hook | null | undefined; hook && typeof hook === "object"; hook = hook.next) {
        if (typeof hook.memoizedState?.current?.convertToPixel === "function") return hook.memoizedState.current as Drawn;
      }
    }
    throw new Error("no chart instance found under the plot");
  };
  const chart = find(), pane = { paneId: "candle_pane" };
  if (by) { chart.scrollByDistance(by); await frames(4); }
  // The candles are chosen once: a trade may add to the last one, but its place on the plot stays.
  const kept = window as unknown as { chartStillCandles?: Point[] };
  kept.chartStillCandles ??= (() => {
    const bars = chart.getDataList().slice(-48);
    const highest = bars.reduce((best, bar) => bar.high > best.high ? bar : best);
    return [bars[0]!, highest, bars.at(-1)!].flatMap(({ timestamp, high, low }) => [{ timestamp, value: high }, { timestamp, value: low }]);
  })();
  const { x, y, width, height } = plot.getBoundingClientRect();
  const scrolls: number[] = [];
  for (let element: HTMLElement | null = plot; element; element = element.parentElement) scrolls.push(element.scrollTop, element.scrollLeft);
  return {
    candles: chart.convertToPixel(kept.chartStillCandles, pane), visible: chart.getVisibleRange(), space: chart.getBarSpace(),
    prices: chart.convertFromPixel([{ x: 0, y: 0 }, { x: 0, y: 200 }], pane).map((point) => point.value),
    plot: { x, y, width, height }, scrolls, page: [window.scrollX, window.scrollY],
  };
}, nudge);

/** The place the chart comes to rest: the header still takes in its first live price just after the page has loaded. */
async function settled(page: Page) {
  let place = await chartPlace(page);
  for (let quiet = 0, tries = 0; quiet < 4 && tries < 40; tries++) {
    await page.waitForTimeout(250);
    const next = await chartPlace(page);
    quiet = isDeepStrictEqual(next, place) ? quiet + 1 : 0;
    place = next;
  }
  return place;
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame} chart stays where it is while cards open, layers switch, the size changes and a trade arrives`, async (t) => {
    const { page } = await openBusyCoin(t, frame);
    const marks = page.locator("[data-traders]");
    const card = page.getByRole("dialog");
    const most = frame === "phone" ? 10 : 20;
    const labels = () => marks.evaluateAll((all) => all.map((mark) => mark.getAttribute("aria-label") ?? ""));
    assert.ok(await marks.count() <= most, "a busy chart stays calm");
    let before = await settled(page);
    const still = async (step: string) => assert.deepEqual(await chartPlace(page), before, step);
    await still("nothing pressed");
    const stretched = await marks.evaluateAll((all) => all.flatMap((mark) => {
      const ring = mark.getBoundingClientRect();
      return [...mark.querySelectorAll(".k-av, img")].map((face) => face.getBoundingClientRect()).filter((face) => face.width !== face.height || face.top < ring.top - .5 || face.bottom > ring.bottom + .5);
    }));
    assert.deepEqual(stretched, [], "every face is round and inside its ring");
    /** Nothing lies over the card: each corner of it is the card's own. */
    const uncovered = async (step: string) => assert.equal(await card.evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return [[left, top], [right, top], [left, bottom], [right, bottom]].every(([x, y]) =>
        element.contains(document.elementFromPoint(x! + (x === left ? 14 : -14), y! + (y === top ? 14 : -14))));
    }), true, step + " lies under nothing");

    const shared = page.locator("[data-traders]:not([data-traders='1'])").first();
    const press = async () => {
      const box = (await shared.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      if (frame === "phone") await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    };
    await press();
    await card.waitFor();
    await still("a card opened by " + (frame === "phone" ? "touch" : "the pointer"));
    const box = (await card.boundingBox())!, view = page.viewportSize()!;
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height, "the card keeps itself on the screen");
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
    await still("the card closed");

    // Focus is what scrolls a page: the first and the last mark, each opened by key.
    for (const mark of [marks.first(), marks.last()]) {
      await mark.evaluate((element: HTMLElement) => element.focus());
      await still("a mark in focus");
      await page.keyboard.press("Enter");
      await card.waitFor();
      await still("a card opened by key");
      await uncovered("a card opened by key");
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
      await still("and closed by key");
    }

    if (frame === "phone") {
      // The menu is behind Chart tools, under the plot: the page stands there from here on.
      await page.getByRole("button", { name: "Chart tools" }).click();
      await page.getByRole("button", { name: /^Overlays/ }).first().scrollIntoViewIfNeeded();
      before = await settled(page);
    }
    const menu = page.getByRole("button", { name: /^Overlays/ }).first();
    /** The menu covers the chart on a phone, so each step is measured with it closed again. */
    const change = async (step: string, act: () => Promise<void>) => {
      await menu.click();
      await card.waitFor();
      await act();
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
      await still(step);
    };
    const flip = (name: string) => card.getByRole("switch", { name, exact: true }).click();
    const size = (name: string) => card.getByRole("radio", { name, exact: true }).or(card.getByRole("button", { name, exact: true })).first().click();
    const all = await marks.count();
    await change("all traders off", () => flip("All traders"));
    const followed = await labels();
    assert.ok(followed.length > 0 && followed.length < all, "some marks are left");
    for (const label of followed) assert.match(label, new RegExp(`(^| )0x\\S*${FRIEND.slice(-4)}$`), "each of the one person the viewer follows");
    await change("Following off", () => flip("Following"));
    assert.equal(await marks.count(), 0);
    await change("both on", async () => { await flip("Following"); await flip("All traders"); });
    await change("overlays hidden", () => card.getByRole("button", { name: "Hide overlays" }).click());
    await change("overlays shown", () => card.getByRole("button", { name: "Show overlays" }).click());
    await change("every size", () => size("All"));
    assert.ok(await marks.count() <= most, "and stays calm with every trade on it");
    await change("only the biggest", () => size("$500"));
    await change("back to $100", () => size("$100"));

    const earlier = await labels();
    // Larger than any of the busy chart's, so it takes a place however full the chart is.
    await stub.emitPoolTrade({ symbol: "AUG", side: "buy", volume_usd: "9000", trader: wallet(200) });
    await page.waitForFunction((old) => {
      const now = [...document.querySelectorAll("[data-traders]")].map((mark) => mark.getAttribute("aria-label") ?? "");
      return now.length !== old.length || now.some((label, index) => label !== old[index]);
    }, earlier, { timeout: 20_000 });
    await still("a trade arrives");

    assert.notDeepEqual(await chartPlace(page, 1), before, "one px of movement fails the checks above");
  });
}
