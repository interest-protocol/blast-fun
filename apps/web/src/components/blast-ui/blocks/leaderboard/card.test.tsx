import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { registerHooks } from "node:module";
import test from "node:test";
import {
  installTestDom,
  testEvent,
} from "../../../../../test/fixtures/social/test-dom.ts";
import {
  createTestQueryClient,
  withQueryClient,
} from "#web/lib/query/test-client.ts";
import { onlineManager } from "@tanstack/react-query";
import {
  accountLoss,
  accountSale,
  accountSample,
  board,
  sale,
  winner,
} from "./example-board.ts";
import { accountPlayer } from "./scores.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
// Resolve the block's extensionless web aliases as local modules under Node.
const aliases = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier.startsWith("#web/") &&
      context.parentURL?.includes("/blocks/leaderboard/")
    )
      return next("../../../../" + specifier.slice(5), context);
    return next(specifier, context);
  },
});
const { saleReplay } = await import("./sale-replay.ts");
const { TradeCard } = await import("./TradeCard.tsx");
const { TradeOwnerContext } = await import("./card-session.ts");
test.after(() => aliases.deregister());

type Share = React.ContextType<typeof TradeOwnerContext>;
const mira = accountPlayer(
  board.traders[0]!,
  accountSample("mira").wallets,
  board.clock_ms,
)!;

async function mount(t: test.TestContext) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  const render = (node: React.ReactNode, share: Share = null) =>
    act(async () =>
      root.render(
        withQueryClient(
          client,
          <TradeOwnerContext.Provider value={share}>
            {node}
          </TradeOwnerContext.Provider>,
        ),
      ),
    );
  return { host, client, render };
}
const button = (host: Element, text: string) =>
  [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.trim().endsWith(text),
  );
function opened(t: test.TestContext) {
  const urls: URL[] = [];
  t.mock.method(window, "open", (url: string) => {
    urls.push(new URL(url));
    return null;
  });
  return urls;
}

test("an account's card names its callsign, rank and board figure, with no SuiNS lookup", async (t) => {
  const { host, client, render } = await mount(t);
  await render(<TradeCard p={mira} t={accountSale} />);
  const start = host.querySelector("svg[role=img]")!;
  assert.doesNotMatch(start.outerHTML, /RANK #|684\.52|884\.52|342\.26/);
  const png = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "PNG")!;
  await act(async () => png.dispatchEvent(testEvent("click")));
  const art = host.querySelector("svg[role=img]")!;
  assert.match(
    art.getAttribute("aria-label")!,
    /^@mira, PnL, all time \+\$[\d.]+M, \$SUI realized PnL \+\$684\.52$/,
  );
  assert.match(art.textContent!, /RANK #01/);
  assert.doesNotMatch(art.textContent!, /0x/);
  assert.doesNotMatch(art.outerHTML, /0x/);
  assert.equal(client.getQueryCache().getAll().length, 1, "only the pre-sale price query");
  assert.ok(host.querySelector('[aria-label="Download trade card"]') ?? button(host, "Retry export"));
  assert.equal(button(host, "Post on X"), undefined);

  // A stale or hidden board figure leaves the line out.
  await render(<TradeCard p={{ ...mira, pnlUsd: null }} t={accountSale} />);
  assert.equal(
    host.querySelector("svg[role=img]")!.getAttribute("aria-label"),
    "@mira, $SUI realized PnL +$684.52",
  );
});

test("the trade preview uses the same full-size photo as the profile", async t => {
  const { host, render } = await mount(t);
  const base = "https://pbs.twimg.com/profile_images/123/photo";
  await render(<TradeCard p={{ ...mira, avatarUrl: base + "_normal.jpg" }} t={accountSale} />);
  const photo = host.querySelector('svg[role=img] image')!;
  assert.equal(photo.getAttribute("href"), base + ".jpg");
  await act(async () => { photo.dispatchEvent(testEvent("error")); });
  assert.equal(photo.getAttribute("href"), base + "_400x400.jpg");
  await act(async () => { photo.dispatchEvent(testEvent("error")); });
  assert.equal(photo.getAttribute("href"), base + "_normal.jpg");
});

test("anyone can download an attributed receipt, only the owner can post it", async (t) => {
  const urls = opened(t);
  const { host, render } = await mount(t);
  const own = { account_id: "a1", callsign: "mira", wallets: [] };
  await render(<TradeCard p={mira} t={accountSale} />, {
    ...own,
    callsign: "kai",
  });
  assert.ok(host.querySelector('[aria-label="Download trade card"]') ?? button(host, "Retry export"));
  assert.equal(button(host, "Post on X"), undefined);
  await render(
    <TradeCard p={mira} t={{ ...accountSale, wallet: winner.wallet }} />,
    own,
  );
  assert.equal(host.querySelector('[aria-label="Download trade card"]'), null);
  assert.equal(button(host, "Retry export"), undefined);
  assert.equal(button(host, "Post on X"), undefined);

  await render(<TradeCard p={mira} t={accountSale} />, own);
  // The DOM fixture has no canvas encoder. Anyone can retry when export fails.
  assert.ok(host.querySelector('[aria-label="Download trade card"]') ?? button(host, "Retry export"));
  assert.ok(button(host, "Post on X"));
  await act(async () => {
    button(host, "Post on X")!.dispatchEvent(testEvent("click"));
  });
  assert.equal(urls.length, 1);
  assert.equal(urls[0]!.origin + urls[0]!.pathname, "https://x.com/intent/post");
  assert.equal(urls[0]!.searchParams.get("url"), "https://www.blast.fun/@mira");
});

test("a wallet's card still posts its transaction", async (t) => {
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  const urls = opened(t);
  const { host, render } = await mount(t);
  await render(<TradeCard p={winner} t={sale} />, {
    account_id: "a1",
    wallets: [{ address: winner.wallet }],
  });
  assert.match(
    host.querySelector("svg[role=img]")!.getAttribute("aria-label")!,
    /^@mira \$SUI sale · Cost/,
  );
  await act(async () => {
    button(host, "Post on X")!.dispatchEvent(testEvent("click"));
  });
  assert.match(urls[0]!.searchParams.get("url")!, new RegExp(sale.digest));
});

test("a sale replays only the available candle closes and keeps realized PnL fixed", async () => {
  const { replayFrame, canPlay } = await import("../profile/pnl-replay.ts");
  const props = { p: mira, t: accountSale };
  const replay = saleReplay(props, "@mira", [{minute: 0, close: "1"}, {minute: 59, close: "3"}]);
  assert.equal(replayFrame(replay, .5).value, 2);
  assert.equal(replayFrame(replay, 0).pnl, replayFrame(replay, 1).pnl);
  assert.ok(replay.line.at(-1)!.at <= accountSale.timestampMs);
  const { PnlReplayArt } = await import("../profile/PnlReplayCard.tsx");
  const frame = (progress: number) => renderToStaticMarkup(<PnlReplayArt replay={replay} progress={progress} />);
  assert.doesNotMatch(frame(.5), /884\.52|684\.52|342\.26/);
  assert.match(frame(1), /Cost \$200\.00.*Sold \$884\.52/);
  assert.match(frame(1), /\+342\.26%/);
  const thin = saleReplay(props, "@mira", null);
  assert.deepEqual(thin.line, []);
  assert.equal(canPlay(thin), true);
  assert.equal(thin.sale?.cost, 200);
  assert.equal(thin.sale?.proceeds, 884.52);
});

test("the rank appears with the sale result and disappears on rewind, with or without a chart", async () => {
  const { PnlReplayArt } = await import("../profile/PnlReplayCard.tsx");
  const candles = [{ minute: 0, close: "2" }, { minute: 59, close: "1" }];
  for (const history of [candles, null]) {
    const replay = saleReplay({ p: { ...mira, rank: 575 }, t: accountLoss }, "@mira", history);
    const frame = (progress: number) => renderToStaticMarkup(<PnlReplayArt replay={replay} progress={progress} />);
    assert.match(frame(1), /RANK #575.*-15\.15%/);
    for (const progress of [0, .5, .999]) {
      const art = frame(progress);
      assert.doesNotMatch(art, /RANK #|15\.15%/);
      assert.match(art, /@mira/);
    }
  }
});
