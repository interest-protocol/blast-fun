import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { PhoneTickerBuy, PhoneTickerLeader } from "./PhoneTicker.tsx";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { focusModal } = await import("#web/components/ui-libraries/modal-focus.ts");
const { PaidPlaces } = await import("../PaidMark.tsx");
const { PhoneTicker } = await import("./PhoneTicker.tsx");

/** The strip's own room, and the space after each coin. */
const [ROOM, GAP] = [300, 12];
const FRAME_MS = 1_000 / 60;

// This DOM lays nothing out: a coin is as wide as its text, one after the other.
const style = document.head.appendChild(document.createElement("style"));
style.textContent = `li { margin-right: ${GAP}px; }`;
const widthOf = (node: Element) => node.tagName === "LI" ? 30 + 8 * (node.textContent ?? "").length : ROOM;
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

const coin = (rank: number, change = "+1.0%"): PhoneTickerLeader => ({
  key: `coin-${rank}`, rank, symbol: `COIN${"X".repeat(rank % 4)}`, name: `Coin ${rank}`, href: `/coin/${rank}`, logo: null, change: { text: change, dir: "up" },
});
const coins = (count: number) => Array.from({ length: count }, (_, at) => coin(at + 1));
const PAID = new Set(["coin-2"]);
const TRADE: PhoneTickerBuy = {
  id: "1", who: { name: "maya", avatar: null }, verb: "bought", amount: 12, pay: "SUI", big: false,
  coin: { symbol: "ORBIT", name: "Orbit", href: "/coin/orbit", logo: null },
};

async function strip(t: TestContext, leaders: readonly PhoneTickerLeader[]) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let queue: FrameRequestCallback[] = [];
  let now = 0;
  t.mock.method(window, "requestAnimationFrame", (step: FrameRequestCallback) => queue.push(step));
  t.mock.method(window, "cancelAnimationFrame", () => { queue = []; });
  const holds: boolean[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  const show = (coins: readonly PhoneTickerLeader[], buy: PhoneTickerBuy | null = null) => act(async () => root.render(
    <PaidPlaces keys={PAID}><PhoneTicker buy={buy} leaders={coins} onHold={(held) => { holds.push(held); }} /></PaidPlaces>));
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
  const finger = (type: string, x: number) => {
    const event = testEvent(type, { touches: type === "touchend" ? [] : [{ clientX: x, clientY: 0, target: list().querySelector("a") }] });
    return act(async () => { list().querySelector("a")!.dispatchEvent(event); return event; });
  };
  return { first, finger, frames, holds, host, list, seen, show, step, wait };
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
  const { frames, seen, show } = await strip(t, coins(10));
  await frames(400);
  /** The coin the strip counts as its first: the one nearest to its left edge. */
  const nearest = () => seen().reduce((a, b) => Math.abs(b.left) < Math.abs(a.left) ? b : a);
  const at = nearest();
  assert.ok(Math.abs(at.left) > 5, "between two coins");
  await show(coins(10).map((leader) => ({ ...leader, change: { text: "+1,234.5%", dir: "up" as const } })));
  await act(async () => {
    for (const { nodes, tell } of [...watches.size]) tell(nodes.map((target) => ({ target })));
  });
  const now = nearest();
  assert.ok(now.width > at.width);
  assert.equal(now.rank, at.rank);
  assert.ok(Math.abs(now.left - at.left) < 2, `${at.left} before, ${now.left} after`);
  assertRound(seen(), 10);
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
