import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import { FEED_POSTS } from "./example-posts.ts";
import type { PostHandlers, PostView } from "./post.ts";
import { TradeDisclosure } from "./TradeDisclosure.tsx";

const handlers: PostHandlers = { onToggle() {}, onRocket() {}, onShare() {}, onBuy() {}, onToggleTrades() {} };

test("a run's figures show only once known: hidden while they wait, with a plus when more follow", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = async (total?: "waiting" | "floor") => {
    const post: PostView = { ...FEED_POSTS[0]!, moreTrades: { count: 19, buys: 13, open: false, ...(total && { total }) } };
    await act(async () => root.render(<TradeDisclosure handlers={handlers} post={post} />));
    const button = host.querySelector("button")!;
    const said = [...host.querySelectorAll("span")].filter((el) => !el.children.length && !el.closest("[aria-hidden]")).map((el) => el.textContent).filter(Boolean);
    return { said, disabled: button.disabled, name: button.getAttribute("aria-label") };
  };
  const { symbol } = FEED_POSTS[0]!.coin!;
  assert.deepEqual(await draw("waiting"), { said: [], disabled: true, name: `Counting $${symbol} trades` });
  assert.deepEqual(await draw("floor"), { said: ["13 buys", "7 sells", "20+ trades"], disabled: false, name: `Show 19 more trades for $${symbol}, at least 20 in all` });
  assert.deepEqual((await draw()).said, ["13 buys", "7 sells", "20 trades"]);
  await act(async () => root.unmount());
  host.remove();
});
