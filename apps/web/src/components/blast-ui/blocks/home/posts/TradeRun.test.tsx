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
  assert.match(card().textContent!, /^\$NOGAS trades: Bought \$985, Sold \$394.*14 trades$/);
  await panel.press(card());
  await waitFor(panel.window, "the trades window");
  assert.equal(panel.host.querySelectorAll("article").length, 2);
  assert.equal(panel.window()?.querySelectorAll("li").length, 14);
  assert.match(panel.window()!.textContent!, /^\$NOGAS trades/);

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

test("a run's figures show only once known", async () => {
  const panel = await drawPanel();
  await panel.draw([{ ...RUN, run: { ...RUN.run!, total: "waiting" } }]);
  const said = () => [...panel.host.querySelectorAll('[aria-haspopup="dialog"] span')].filter((el) => !el.children.length && !el.closest("[aria-hidden]")).map((el) => el.textContent).join(" ");
  assert.match(said(), /\$NOGAS trades:\s+Counting/);
  assert.doesNotMatch(said(), /\$985|14/);
  await panel.draw([{ ...RUN, run: { ...RUN.run!, bought: "Bought $985+", total: "floor" } }]);
  assert.match(panel.host.querySelector('[aria-haspopup="dialog"]')!.textContent!, /Bought \$985\+.*14\+ trades$/);
  await panel.end();
});
