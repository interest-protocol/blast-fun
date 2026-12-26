import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";
import { EXAMPLE_NOW, FEED_POSTS } from "./example-posts.ts";
import type { PostHandlers, PostView } from "./post.ts";

const RUN = FEED_POSTS[0]!;
const OTHER = FEED_POSTS[1]!;

async function drawPanel() {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { PostsPanel } = await import("./PostsPanel.tsx");
  const { QueryProvider } = await import("#web/lib/query/provider.tsx");
  const bought: string[] = [];
  const handlers: PostHandlers = { onToggle() {}, onRocket() {}, onShare() {}, onBuy: (id) => bought.push(id) };
  const host = document.body.appendChild(document.createElement("div"));
  host.dataset.blastUi = "";
  const root = createRoot(host);
  return {
    host, bought,
    window: () => document.querySelector<HTMLElement>('[role="dialog"]'),
    press: (button: HTMLElement) => act(async () => button.click()),
    draw: (posts: readonly PostView[]) => act(async () => root.render(
      <QueryProvider><PostsPanel frame="desktop" handlers={handlers} more={false} newPosts={null} now={EXAMPLE_NOW} onShowNew={() => {}} posts={posts} /></QueryProvider>)),
    end: async () => { await act(async () => root.unmount()); host.remove(); },
  };
}

test("a press on a run lists its trades in a window with the coin's buy, and leaves the feed as it is", async () => {
  const panel = await drawPanel();
  await panel.draw([RUN, OTHER]);
  const card = () => panel.host.querySelector<HTMLElement>('[aria-haspopup="dialog"]')!;
  assert.match(card().textContent!, /^\$NOGAS trades: Bought \$985, Sold \$394.*14 trades by 4 people$/);
  await panel.press(card());
  await waitFor(panel.window, "the trades window");
  assert.equal(panel.host.querySelectorAll("article").length, 2);
  assert.equal(panel.window()?.querySelectorAll("li").length, 14);
  assert.match(panel.window()!.textContent!, /^\$NOGAS trades14 trades by 4 peopleOct \d+, \d\d:\d\d – Oct \d+, \d\d:\d\d/);

  // A newer trade takes the card over: the window stays with its run, and its Buy with the card.
  const newer = { ...RUN.run!.trades[1]!, id: "newer" };
  await panel.draw([{ ...RUN, id: "newer", run: { ...RUN.run!, trades: [newer, ...RUN.run!.trades] } }, OTHER]);
  assert.equal(panel.window()?.querySelectorAll("li").length, 15);
  await panel.press(panel.window()!.querySelector<HTMLElement>('[aria-label^="Quick buy"]')!);
  assert.deepEqual(panel.bought, ["newer"]);

  // An older page puts another coin's trade between two of them: the window keeps all it had, the newer one too.
  const rest = RUN.run!.trades.slice(1);
  await panel.draw([{ ...RUN, id: "newer", run: { ...RUN.run!, trades: [newer, RUN.run!.trades[0]!] } }, OTHER, { ...RUN, id: rest[0]!.id, run: { ...RUN.run!, trades: rest } }]);
  assert.equal(panel.window()?.querySelectorAll("li").length, 15);
  await panel.press(panel.window()!.querySelector<HTMLElement>('[aria-label^="Quick buy"]')!);
  assert.deepEqual(panel.bought, ["newer", "newer"]);
  await panel.end();
});

test("a full card's window keeps its forty trades when a newer one moves the last to the next card", async () => {
  const trades = Array.from({ length: 41 }, (_, n) => ({ ...RUN.run!.trades[0]!, id: `n${41 - n}` }));
  const card = (own: typeof trades): PostView => ({ ...RUN, id: own[0]!.id, run: { ...RUN.run!, trades: own } });
  const panel = await drawPanel();
  await panel.draw([card(trades.slice(1))]);
  await panel.press(panel.host.querySelector<HTMLElement>('[aria-haspopup="dialog"]')!);
  await waitFor(panel.window, "the trades window");
  await panel.draw([card(trades.slice(0, 40)), { ...RUN, id: "n1" }]);
  assert.equal(panel.window()?.querySelectorAll("li").length, 40);
  await panel.end();
});

test("several people's card is its coin's: no rocket, and the coin's name in its well; one person's keeps the person", async () => {
  const panel = await drawPanel();
  const [who] = RUN.run!.people;
  await panel.draw([RUN, { ...RUN, id: "one", author: who!, run: { ...RUN.run!, people: [who!] } }, OTHER]);
  const cards = [...panel.host.querySelectorAll("article")];
  assert.deepEqual(cards.map((card) => card.querySelector("h3")!.textContent), ["$NOGAS trades, Oct 6 – 11", "Nova Fox, Oct 6 – 11", "kai, 18m"]);
  assert.deepEqual(cards.map((card) => card.querySelector('[aria-label^="Rocket"]') !== null), [false, false, true]);
  assert.deepEqual(cards.map((card) => card.querySelector("a b")!.textContent), ["Nogas", "$NOGAS", "$AUG"]);
  assert.match(cards[1]!.textContent!, /14 trades(?! by)/);
  await panel.end();
});

test("the window says the day over the first trade of each, and none over a run within one day", async () => {
  const today = new Date(EXAMPLE_NOW).getDate();
  const at = (daysAgo: number, hour: number) => new Date(2026, 9, today - daysAgo, hour).getTime();
  const opened = async (...times: number[]) => {
    const trades = times.map((time, n) => ({ ...RUN.run!.trades[0]!, id: n ? `d${n}` : "f1", at: time }));
    const panel = await drawPanel();
    await panel.draw([{ ...RUN, run: { ...RUN.run!, trades } }]);
    await panel.press(panel.host.querySelector<HTMLElement>('[aria-haspopup="dialog"]')!);
    await waitFor(panel.window, "the trades window");
    const said = { text: panel.window()!.textContent!, days: [...panel.window()!.querySelectorAll("li p")].map((day) => day.textContent) };
    await panel.end();
    return said;
  };
  const long = await opened(at(0, 1), at(0, 0), at(1, 23), at(3, 12));
  assert.deepEqual(long.days, ["Today", `Oct ${today - 1}`, `Oct ${today - 3}`]);
  assert.match(long.text, /Bought · 23:00/, "a time of day under its day, not an age");
  const short = await opened(at(1, 9), at(1, 6));
  assert.deepEqual(short.days, []);
  assert.ok(short.text.includes(`Oct ${today - 1}, 06:00 – 09:00`), short.text);
});

test("a run's figures show only once known", async () => {
  const panel = await drawPanel();
  await panel.draw([{ ...RUN, run: { ...RUN.run!, total: "waiting" } }]);
  const said = () => [...panel.host.querySelectorAll('[aria-haspopup="dialog"] span')].filter((el) => !el.children.length && !el.closest("[aria-hidden]")).map((el) => el.textContent).join(" ");
  assert.match(said(), /\$NOGAS trades:\s+Counting/);
  assert.doesNotMatch(said(), /\$985|14/);
  await panel.draw([{ ...RUN, run: { ...RUN.run!, bought: "Bought $985+", total: "floor" } }]);
  assert.match(panel.host.querySelector('[aria-haspopup="dialog"]')!.textContent!, /Bought \$985\+.*14\+ trades by 4\+ people$/);
  await panel.end();
});
