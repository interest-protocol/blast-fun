import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { PhoneTickerBuy } from "./PhoneTicker.tsx";
import type { TopTenLeader } from "./PhoneTopTen.tsx";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { focusModal } = await import("#web/components/ui-libraries/modal-focus.ts");
const { PaidPlaces } = await import("../PaidMark.tsx");
const { PhoneTicker } = await import("./PhoneTicker.tsx");

/** The strip's own room, and the space after each coin. */
const [ROOM, GAP] = [300, 12];
let room = ROOM;
const FRAME_MS = 1_000 / 60;

// This DOM lays nothing out: a coin is as wide as its text, one after the other.
const style = document.head.appendChild(document.createElement("style"));
style.textContent = `li { margin-right: ${GAP}px; }`;
const widthOf = (node: Element) => node.tagName === "LI" ? 30 + 8 * (node.textContent ?? "").length : room;
const leftOf = (node: Element): number => {
  const before = node.tagName === "LI" ? node.previousElementSibling : null;
  return before ? leftOf(before) + widthOf(before) + GAP : 0;
};
Object.defineProperties(window.HTMLElement.prototype, {
  offsetLeft: { get(this: HTMLElement) { return leftOf(this); } },
  offsetParent: { get(this: HTMLElement) { return this.parentElement; } },
  offsetWidth: { get(this: HTMLElement) { return widthOf(this); } },
});

type Watch = { nodes: Element[]; tell: (entries: object[]) => void };
const watches = { screen: new Set<Watch>(), size: new Set<Watch>() };
function observer(kind: keyof typeof watches) {
  return class {
    watch: Watch;
    constructor(tell: Watch["tell"]) { this.watch = { nodes: [], tell }; }
    observe(node: Element) { this.watch.nodes.push(node); watches[kind].add(this.watch); }
    unobserve() {}
    disconnect() { watches[kind].delete(this.watch); }
    takeRecords() { return []; }
  };
}
Object.assign(globalThis, { IntersectionObserver: observer("screen"), ResizeObserver: observer("size") });

const coin = (rank: number, change = "+1.0%"): TopTenLeader => ({
  key: `coin-${rank}`, rank, symbol: `COIN${"X".repeat(rank % 4)}`, name: `Coin ${rank}`, href: `/coin/${rank}`, logo: null, change: { text: change, dir: "up" },
});
const coins = (count: number) => Array.from({ length: count }, (_, at) => coin(at + 1));
const longer = coins(10).map((leader) => ({ ...leader, change: { text: "+1,234.5%", dir: "up" as const } }));
const PAID = new Set(["coin-2"]);
const TRADE: PhoneTickerBuy = {
  id: "1", who: { name: "maya", avatar: null }, verb: "bought", amount: 12, pay: "SUI", big: false,
  coin: { symbol: "ORBIT", name: "Orbit", href: "/coin/orbit", logo: null },
};

async function strip(t: TestContext, leaders: readonly TopTenLeader[]) {
  // The date too: Embla takes a focus for the Tab key's only within 10 ms of it, and this DOM can be slower.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000 });
  let queue: FrameRequestCallback[] = [];
  let now = 0;
  t.mock.method(window, "requestAnimationFrame", (step: FrameRequestCallback) => queue.push(step));
  t.mock.method(window, "cancelAnimationFrame", () => { queue = []; });
  const holds: boolean[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  const show = (coins: readonly TopTenLeader[], buy: PhoneTickerBuy | null = null) => act(async () => root.render(
    <PaidPlaces keys={PAID}><PhoneTicker buy={buy} leaders={coins} onRetry={() => {}} onHold={(held) => { holds.push(held); }} /></PaidPlaces>));
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const wait = (ms: number) => act(async () => { t.mock.timers.tick(ms); });
  /** One picture. The strip moves its own coins, without React. */
  const step = () => {
    now += FRAME_MS;
    const due = queue;
    queue = [];
    for (const run of due) run(now);
  };
  /** The strip starts on a timer. */
  const frames = async (count: number) => {
    await wait(5);
    await act(async () => { for (let at = 0; at < count; at += 1) step(); });
  };
  await show(leaders);
  // The first measure can ask for the coins twice, and the second one starts the strip.
  await wait(5);
  await wait(5);
  const list = () => host.querySelector<HTMLElement>('ul[aria-label="Top 10 trending coins"]')!;
  const shift = (node: HTMLElement) => Number(/translate3d\((-?[\d.]+)px/.exec(node.style.transform)?.[1] ?? 0);
  /** Every coin as it stands on the strip, from left to right. */
  const placed = () => Array.from(list().children as HTMLCollectionOf<HTMLElement>, (node) => ({
    rank: Number(/#(\d+)/.exec(node.textContent ?? "")![1]), left: shift(list()) + node.offsetLeft + shift(node), width: node.offsetWidth,
  })).sort((a, b) => a.left - b.left);
  const seen = () => placed().filter(({ left, width }) => left + width > 0 && left < ROOM);
  /** Where the first coin on the strip stands. */
  const first = () => { const { rank, left } = seen()[0]!; return { rank, left }; };
  /** The coin the strip counts as its first: the one nearest to its left edge. */
  const nearest = () => seen().reduce((a, b) => Math.abs(b.left) < Math.abs(a.left) ? b : a);
  /** On until #1 comes in behind #10, where two laps meet. */
  const toSeam = async () => {
    await frames(400);
    for (let at = 0; at < 300 && nearest().rank !== 1; at += 1) await frames(10);
    assert.equal(nearest().rank, 1);
    assert.ok(nearest().left > 5);
  };
  /** The browser tells the strip that its coins have a new size. */
  const resized = () => act(async () => {
    for (const { nodes, tell } of [...watches.size]) tell(nodes.map((target) => ({ target })));
  });
  /** The Tab key brings the reader to this coin. */
  const tab = (rank: number) => act(async () => {
    const link = list().querySelectorAll("a")[rank - 1]!;
    t.mock.method(link, "matches", (selector: string) => selector === ":focus-visible");
    document.dispatchEvent(testEvent("keydown", { code: "Tab" }));
    link.focus();
  });
  const finger = (type: string, x: number) => {
    const event = testEvent(type, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: 0, target: list().querySelector("a") }] });
    return act(async () => { list().querySelector("a")!.dispatchEvent(event); return event; });
  };
  return { first, finger, frames, holds, host, list, nearest, resized, seen, show, step, tab, toSeam, wait };
}

/** The coins on the strip follow each other round, one gap apart, from its left edge to its right one. */
function assertRound(seen: readonly { rank: number; left: number; width: number }[], count: number) {
  const said = seen.map(({ rank, left, width }) => `#${rank} ${left.toFixed(1)}..${(left + width).toFixed(1)}`).join("  ");
  assert.ok(seen[0]!.left <= GAP + 1, `a hole at the start: ${said}`);
  assert.ok(seen.at(-1)!.left + seen.at(-1)!.width >= ROOM - GAP - 1, `a hole at the end: ${said}`);
  for (const [at, next] of seen.slice(1).entries()) {
    const before = seen[at]!;
    assert.equal(next.rank, before.rank % count + 1, said);
    assert.ok(Math.abs(next.left - before.left - before.width - GAP) < 1, said);
  }
}

for (const count of [10, 3]) {
  test(`the phone's Top 10 goes round by itself with ${count} coins: #1 follows the last one with no hole and no jump`, async (t) => {
    const { holds, host, list, seen, step } = await strip(t, coins(count));
    const ranks = new Set<number>();
    let before = seen()[0]!;
    // One round and a half.
    for (let at = 0; at < 2_700; at += 1) {
      step();
      const now = seen();
      assertRound(now, count);
      const same = now.find(({ rank }) => rank === before.rank);
      if (same && same.left <= before.left) assert.ok(before.left - same.left < 1.7, `#${same.rank} went from ${before.left} to ${same.left} in one picture`);
      before = now[0]!;
      ranks.add(before.rank);
    }
    assert.equal(ranks.size, count, "each coin was the first one once");
    assert.deepEqual(holds, [], "its own movement holds no order");
    const read = [...list().children].filter((item) => !item.hasAttribute("aria-hidden"));
    assert.equal(read.length, count, "a screen reader hears each coin once");
    assert.equal([...host.querySelectorAll("a")].filter((link) => link.tabIndex >= 0).length, count);
  });
}

test("coins that all fit stand still, and none is drawn twice", async (t) => {
  const { first, frames, list } = await strip(t, coins(2));
  await frames(60);
  assert.deepEqual(first(), { rank: 1, left: 0 });
  assert.equal(list().children.length, 2);
});

test("a finger stops the strip, a swipe moves it, and it goes on once the swipe has come to rest", async (t) => {
  const { finger, first, frames, holds, wait } = await strip(t, coins(10));
  await frames(30);
  await finger("touchstart", 200);
  await frames(1);
  const stopped = first();
  await frames(30);
  assert.deepEqual(first(), stopped);
  assert.deepEqual(holds, [true]);
  assert.equal((await finger("touchmove", 190)).defaultPrevented, true);
  await finger("touchmove", 150);
  await frames(30);
  const pulled = first();
  assert.ok(pulled.rank > stopped.rank || pulled.left < stopped.left - 20, `from ${JSON.stringify(stopped)} to ${JSON.stringify(pulled)}`);
  await finger("touchend", 150);
  await frames(5);
  assert.deepEqual(holds, [true], "the order waits for the glide too");
  await frames(200);
  const rest = first();
  await frames(30);
  assert.deepEqual(first(), rest);
  await wait(250);
  assert.deepEqual(holds, [true, false]);
  await frames(30);
  assert.notDeepEqual(first(), rest);
});

test("a trade takes the slot, and after it the strip goes on from where it was", async (t) => {
  const { first, frames, host, list, show } = await strip(t, coins(10));
  await frames(400);
  const at = first();
  assert.ok(at.rank > 1);
  await show(coins(10), TRADE);
  await frames(60);
  assert.ok(host.querySelector('a[aria-label^="maya bought"]'));
  assert.ok(list().closest("[inert]"), "the coins under the trade cannot be reached");
  await show(coins(10));
  assert.equal(list().closest("[inert]"), null);
  const back = first();
  assert.equal(back.rank, at.rank);
  assert.ok(Math.abs(back.left - at.left) < 2, `${at.left} before the trade, ${back.left} after it`);
  await frames(30);
  assert.ok(first().left < back.left || first().rank !== back.rank);
});

test("a figure that gets longer does not make the strip jump", async (t) => {
  const { frames, nearest, resized, seen, show } = await strip(t, coins(10));
  await frames(400);
  const at = nearest();
  assert.ok(Math.abs(at.left) > 5, "between two coins");
  await show(longer);
  await resized();
  const now = nearest();
  assert.ok(now.width > at.width);
  assert.equal(now.rank, at.rank);
  assert.ok(Math.abs(now.left - at.left) < 2, `${at.left} before, ${now.left} after`);
  assertRound(seen(), 10);
});

test("a figure that gets longer while #10 leaves does not move #1", async (t) => {
  const { nearest, resized, seen, show, toSeam } = await strip(t, coins(10));
  await toSeam();
  const at = nearest();
  await show(longer);
  await resized();
  assert.equal(nearest().rank, 1);
  assert.ok(Math.abs(nearest().left - at.left) < 2, `${at.left} before, ${nearest().left} after`);
  assertRound(seen(), 10);
});

test("a figure that gets longer under a finger does not end the swipe", async (t) => {
  const { finger, frames, nearest, resized, seen, show, toSeam, wait } = await strip(t, coins(10));
  await frames(30);
  await finger("touchstart", 200);
  await finger("touchmove", 190);
  await show(longer);
  await resized();
  await frames(30);
  const { rank, left } = nearest();
  await finger("touchmove", 170);
  await frames(30);
  const pulled = seen().find((leader) => leader.rank === rank)!;
  assert.ok(Math.abs(left - pulled.left - 20) < 2, `${left} before the finger moved 20, ${pulled.left} after it`);
  await finger("touchend", 170);
  await frames(200);
  await wait(250);
  await toSeam();
  assertRound(seen(), 10);
});

test("a figure that gets longer after a touch that moved nothing leaves no hole, also with Reduce Motion", async (t) => {
  Object.assign(window, { reducedMotion: true });
  t.after(() => Object.assign(window, { reducedMotion: false }));
  const { finger, frames, nearest, resized, seen, show } = await strip(t, coins(10));
  // By hand back past #1, so #10 comes in before it.
  await finger("touchstart", 100);
  await finger("touchmove", 150);
  await frames(30);
  await finger("touchend", 150);
  await frames(200);
  assert.equal(seen()[0]!.rank, 10);
  const at = nearest();
  assert.equal(at.rank, 1);
  await finger("touchstart", 100);
  await finger("touchend", 100);
  await frames(5);
  await show(longer);
  await resized();
  assertRound(seen(), 10);
  assert.ok(Math.abs(nearest().left - at.left) < 2);
});

test("a tap opens its coin, and the end of a swipe opens none", async (t) => {
  const { finger, frames, list } = await strip(t, coins(10));
  const link = list().querySelector("a")!;
  let opened = 0;
  link.addEventListener("click", (event) => { event.preventDefault(); opened += 1; });
  const click = () => act(async () => { link.dispatchEvent(testEvent("click")); });
  await finger("touchstart", 200);
  await finger("touchend", 200);
  await click();
  assert.equal(opened, 1);
  await finger("touchstart", 200);
  await finger("touchmove", 150);
  await finger("touchend", 150);
  await click();
  assert.equal(opened, 1);
  await frames(200);
});

test("the strip goes on after the Tab key went from coin to coin and left", async (t) => {
  const { first, frames, holds, tab, wait } = await strip(t, coins(10));
  await tab(2);
  await tab(3);
  assert.deepEqual(first(), { rank: 3, left: 0 });
  assert.deepEqual(holds, [true]);
  await act(async () => (document.activeElement as HTMLElement).blur());
  await wait(250);
  await frames(30);
  assert.deepEqual(holds, [true, false]);
  assert.ok(first().left < 0 || first().rank !== 3);
});

test("a mouse that lets go beside the strip ends its hold", async (t) => {
  const { holds, list, wait } = await strip(t, coins(10));
  await act(async () => { list().querySelector("a")!.dispatchEvent(testEvent("pointerdown", { pointerType: "mouse" })); });
  assert.deepEqual(holds, [true]);
  await act(async () => { document.body.dispatchEvent(testEvent("pointerup", { pointerType: "mouse" })); });
  await wait(250);
  assert.deepEqual(holds, [true, false]);
});

test("Retry that goes away under a resting finger lets the order go once the finger leaves", async (t) => {
  const { holds, host, show, wait } = await strip(t, []);
  const retry = host.querySelector("button")!;
  await act(async () => { retry.dispatchEvent(testEvent("touchstart", { touches: [{ target: retry }] })); });
  await show(coins(10));
  assert.equal(retry.isConnected, false);
  await act(async () => { retry.dispatchEvent(testEvent("touchend", { touches: [] })); });
  await wait(250);
  assert.deepEqual(holds, [true, false]);
});

test("#10 has room for its two digits in the second lap too", async (t) => {
  room = 1_300;
  t.after(() => { room = ROOM; });
  const { list } = await strip(t, coins(10));
  const items = [...list().children];
  assert.equal(items.length, 20);
  assert.ok(items[9]!.className);
  assert.equal(items[19]!.className, items[9]!.className);
  assert.equal(items.filter(({ className }) => className).length, 2);
});

test("the strip rests off screen, in a hidden tab and under a sheet, and goes on after each", async (t) => {
  const { first, frames, list } = await strip(t, coins(10));
  const moves = async () => {
    await frames(3);
    const before = first();
    await frames(20);
    return JSON.stringify(first()) !== JSON.stringify(before);
  };
  const onScreen = (isIntersecting: boolean) => act(async () => {
    for (const { nodes, tell } of [...watches.screen]) if (nodes.includes(list().parentElement!)) tell([{ target: nodes[0], isIntersecting }]);
  });
  const hidden = (value: boolean) => act(async () => {
    Object.defineProperty(document, "hidden", { configurable: true, value });
    document.dispatchEvent(new window.Event("visibilitychange") as unknown as Event);
  });
  assert.equal(await moves(), true);
  await onScreen(false);
  assert.equal(await moves(), false);
  await onScreen(true);
  assert.equal(await moves(), true);
  await hidden(true);
  assert.equal(await moves(), false);
  await hidden(false);
  assert.equal(await moves(), true);
  const sheet = document.body.appendChild(document.createElement("div"));
  let close: (() => void) | undefined;
  await act(async () => { close = focusModal(sheet); });
  assert.equal(await moves(), false);
  await act(async () => close?.());
  sheet.remove();
  assert.equal(await moves(), true);
});

test("an open Boosted note stops the strip, and a trade closes it", async (t) => {
  const { first, frames, host, show } = await strip(t, coins(10));
  await frames(10);
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Boosted, Coin 2"]')!.click());
  assert.ok(document.querySelector('[aria-label^="Boosted. "]'));
  await frames(5);
  const at = first();
  await frames(30);
  assert.deepEqual(first(), at);
  await show(coins(10), TRADE);
  assert.equal(document.querySelector('[aria-label^="Boosted. "]'), null);
  await show(coins(10));
  await frames(30);
  assert.notDeepEqual(first(), at);
});
