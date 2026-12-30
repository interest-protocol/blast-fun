import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { Locator, Page } from "playwright-core";

import { COINS, openHome, stub, type Frame } from "../lib/home.ts";
import { VIEWER } from "../stub/board.ts";
import { FIXTURE_DEPLOYMENT } from "../stub/coin-fixtures.ts";

/*
 * Pressing a mark opens a card on top of the chart, and nothing under it moves (Jose, 2026-12-25): no candle, no
 * scale, no plot and no page. The same holds when marks come and go.
 */
const path = `/coin/${encodeURIComponent(COINS.AUG!.coinType)}?range=all&interval=1h`;
const wallet = (index: number) => `0x${(index + 1).toString(16).padStart(64, "0")}`;
/** Someone the viewer follows. */
const FRIEND = wallet(7);

type Size = Readonly<{ width: number; height: number }>;

async function openBusyCoin(t: TestContext, frame: Frame, size?: Size) {
  const home = await openHome(t, { frame, path: "/", signedIn: true, reducedMotion: true, storage: { "blast.coin-chart.wallet-tags": "shown", "blast.coin-chart.followed-trades": "shown", "blast.coin-chart.own-trades": "shown" } });
  const { page } = home;
  if (size) await page.setViewportSize(size);
  await stub.busyChart("AUG");
  // A mark is a followed person's only once the naming rule names them.
  await page.route("**/api/social/home/trader-profiles**", (route) => {
    const asked = JSON.parse(new URL(route.request().url()).searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    return route.fulfill({ json: Object.fromEntries(asked.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, address === FRIEND ? { callsign: "friend", avatarUrl: null } : null])) });
  });
  // The stub's viewer has a vesting to claim, and the toast that says so would lie over a card at the foot of the window.
  await page.route("**/api/social/me/vesting", (route) => route.fulfill({ json: { wallet: VIEWER.address, schedules: [] } }));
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

/** Desktop windows from a small laptop up, each with its own place for the menu and the cards, and a phone. */
const VIEWS: readonly (readonly [string, Frame, Size?])[] = [
  ["desktop", "desktop"], ...([[1440, 820], [1290, 900], [1100, 900], [1280, 720]] as const).map(([width, height]) => [`${width}x${height}`, "desktop", { width, height }] as const),
  ["phone", "phone"],
];

/** How far a box reaches past the window's edges, in px. */
const outside = (page: Page, target: Locator) => target.evaluate((element) => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return Math.max(0, -left, -top, right - innerWidth, bottom - innerHeight);
});

for (const [name, frame, size] of VIEWS) {
  test(`${name} chart stays where it is while cards open, layers switch, the size changes and a trade arrives`, async (t) => {
    const { page } = await openBusyCoin(t, frame, size);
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
    /** A person's own press, at the px where the target stands: Playwright's click would first scroll it into view. */
    const press = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      assert.ok(await target.evaluate((element, [x, y]) => element.contains(document.elementFromPoint(x!, y!)), [x, y]), `${await target.getAttribute("aria-label") ?? await target.textContent()} can be pressed where it stands`);
      if (frame === "phone") await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    };
    /** Someone scrolls to what is off the window before they press it: from there on nothing may move. */
    const reach = async (target: Locator) => {
      if (await outside(page, target) === 0) return;
      await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
      before = await settled(page);
    };
    await reach(shared);
    await press(shared);
    await card.waitFor();
    await still("a card opened by " + (frame === "phone" ? "touch" : "the pointer"));
    const box = (await card.boundingBox())!, view = page.viewportSize()!;
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height, "the card keeps itself on the screen");
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
    await still("the card closed");

    // Focus is what scrolls a page: the first and the last mark, each opened by key.
    for (const mark of [marks.first(), marks.last()]) {
      await reach(mark);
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
    await reach(menu);
    /** A row further down the menu's own list is scrolled to there; the page must not go with it. */
    const pick = async (target: Locator) => {
      await target.evaluate((element) => {
        const list = element.closest<HTMLElement>("[class*=controls]");
        if (list) list.scrollTop += element.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2;
      });
      await press(target);
    };
    /** The menu covers the chart on a phone, so each step is measured with it closed again. */
    const change = async (step: string, act: () => Promise<void>) => {
      await press(menu);
      await card.waitFor();
      assert.equal(await outside(page, card), 0, "the menu fits the window: " + step);
      await act();
      await page.keyboard.press("Escape");
      await card.waitFor({ state: "hidden" });
      await still(step);
    };
    const flip = (name: string) => pick(card.getByRole("switch", { name, exact: true }));
    const least = (name: string) => pick(card.getByRole("radio", { name, exact: true }).or(card.getByRole("button", { name, exact: true })).first());
    const all = await marks.count();
    await change("all traders off", () => flip("All traders"));
    const followed = await labels();
    assert.ok(followed.length > 0 && followed.length < all, "some marks are left");
    for (const label of followed) assert.match(label, /@friend$/, "each of the one person the viewer follows");
    await change("Following off", () => flip("Following"));
    assert.equal(await marks.count(), 0);
    await change("both on", async () => { await flip("Following"); await flip("All traders"); });
    await change("overlays hidden", () => press(card.getByRole("button", { name: "Hide overlays" })));
    await change("overlays shown", () => press(card.getByRole("button", { name: "Show overlays" })));
    await change("every size", () => least("All"));
    assert.ok(await marks.count() <= most, "and stays calm with every trade on it");
    await change("only the biggest", () => least("$500"));
    await change("back to $100", () => least("$100"));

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

test("drawing takes only its own presses: a mark under a tool in hand gets the point, and marks, moving, zooming and the reset work after", async (t) => {
  const { page } = await openBusyCoin(t, "desktop");
  const plot = page.locator("[data-kline-plot]");
  const card = page.getByRole("dialog");
  const picture = (name: string) => process.env.E2E_ARTIFACTS ? page.screenshot({ path: `${process.env.E2E_ARTIFACTS}/draw-${name}.png` }) : undefined;
  const draw = async (tool: string) => {
    await page.getByRole("button", { name: /^Draw/ }).click();
    await page.getByRole("menuitem", { name: tool, exact: true }).click();
    await page.getByRole("button", { name: "Cancel", exact: true }).waitFor();
  };
  const said = (count: number) => page.getByRole("button", { name: count ? `Draw, ${count} on this coin` : "Draw", exact: true }).waitFor();
  /** A mark opens its card where it stands, and the chart stays. */
  const pressMark = async (step: string) => {
    const before = await settled(page);
    const box = (await page.locator("[data-traders]").last().boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await card.waitFor({ timeout: 5_000 });
    assert.deepEqual(await chartPlace(page), before, `${step}: the chart stays under the card`);
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "hidden" });
  };
  /** The wheel zooms, a drag beside the drawings moves, and a double click brings the start back. */
  const travel = async (step: string) => {
    const box = (await plot.boundingBox())!, [x, y] = [box.x + box.width * .8, box.y + box.height * .75];
    const start = await settled(page);
    await page.mouse.move(x, y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -240);
    await page.keyboard.up("Control");
    const zoomed = await settled(page);
    assert.notDeepEqual(zoomed.space, start.space, `${step}: the wheel zooms`);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 90, y, { steps: 6 });
    await page.mouse.up();
    const moved = await settled(page);
    assert.notDeepEqual(moved.visible, zoomed.visible, `${step}: a drag moves the chart`);
    await page.mouse.dblclick(x, y);
    assert.deepEqual((await settled(page)).visible, start.visible, `${step}: a double click resets`);
  };
  await pressMark("nothing drawn");
  await travel("nothing drawn");

  const still = await settled(page);
  await draw("Price line");
  await picture("in-hand");
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  assert.ok(await cancel.isVisible(), "the tool stays in hand until it is used or put down");
  await page.keyboard.press("Escape");
  await cancel.waitFor({ state: "hidden" });
  const box = (await plot.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await draw("Price line");
  const mark = (await page.locator("[data-traders]").last().boundingBox())!;
  await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await said(1);
  assert.equal(await card.count(), 0, "the click placed the line and opened no card");
  await draw("Measure");
  await page.mouse.click(...at(.3, .6));
  await page.mouse.move(...at(.5, .4), { steps: 5 });
  await page.mouse.dblclick(...at(.5, .4));
  await said(2);
  assert.deepEqual((await settled(page)).visible, still.visible, "drawing leaves the chart where it was");
  await picture("two");
  await page.keyboard.press("Escape");
  await pressMark("two drawings");
  await travel("two drawings");
  const visible = (await settled(page)).visible;
  await page.mouse.move(...at(.42, .52));
  await page.mouse.down();
  await page.mouse.move(...at(.34, .52), { steps: 6 });
  await page.mouse.up();
  assert.notDeepEqual((await settled(page)).visible, visible, "a drag inside a measure moves the chart");
  await page.reload({ waitUntil: "load" });
  await said(2);
  await page.getByRole("button", { name: /^Draw/ }).click();
  await page.getByRole("menuitem", { name: "Remove all", exact: true }).click();
  await said(0);
});

test("a drawing tool in hand takes a click on a mark, and the marks take theirs back once it is put down", async (t) => {
  const { page } = await openBusyCoin(t, "desktop");
  await settled(page);
  const pressable = () => page.locator("[data-traders]").evaluateAll((all) => all.filter((mark) => {
    const { left, top, width, height } = mark.getBoundingClientRect();
    return mark.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  }).length);
  const before = await pressable();
  assert.ok(before > 2);
  await page.getByRole("button", { name: /^Draw/ }).filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: /measure/i }).first().click();
  await page.locator("[data-kline-plot] [data-drawing]").first().waitFor();
  assert.equal(await pressable(), 0);
  // While the menu fades it still has the keyboard, and Escape is its own.
  await page.getByRole("menu", { includeHidden: true }).waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.locator("[data-kline-plot] [data-drawing]").first().waitFor({ state: "detached" });
  assert.equal(await pressable(), before);
});

test("desktop: measuring the candle menu keeps the bottom of the plot in place", async t => {
  const { page } = await openHome(t, { frame: "desktop", path: "/", signedIn: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/coin/${encodeURIComponent(COINS.MOON!.coinType)}`);
  const chart = page.locator('[data-compact-chart][style*="--coin-plot-top"]:visible');
  await chart.locator("[data-interval-menu]").waitFor();
  await chart.locator("[data-kline-plot][data-timing-state=settled] canvas").first().waitFor({ timeout: 30_000 });
  // Compare the loading estimate and the measured plot on the same frame.
  const shift = await chart.evaluate((node: HTMLElement) => {
    const plot = node.querySelector("[data-kline-plot]")!;
    const bottom = plot.getBoundingClientRect().bottom;
    const top = node.style.removeProperty("--coin-plot-top");
    try {
      return Math.abs(plot.getBoundingClientRect().bottom - bottom);
    } finally {
      node.style.setProperty("--coin-plot-top", top);
    }
  });
  assert.ok(shift <= 1, `the plot moved ${shift}px after measurement`);
  const trigger = chart.locator("[data-interval-menu]");
  const plot = chart.locator("[data-kline-plot]");
  const before = await plot.boundingBox();
  await trigger.click();
  const picker = page.getByRole("dialog", { name: "Candle interval" });
  await picker.waitFor();
  assert.equal(await picker.getByRole("button", { pressed: true }).count(), 1);
  await picker.locator('[aria-pressed="true"]:focus').waitFor();
  assert.equal(await picker.getByRole("button").count(), 12);
  assert.ok(await picker.evaluate(node => node.scrollHeight <= node.clientHeight && node.clientHeight < 160),
    "all intervals fit in three compact rows without scrolling");
  assert.deepEqual(await plot.boundingBox(), before);
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
  assert.deepEqual(await plot.boundingBox(), before);
});
