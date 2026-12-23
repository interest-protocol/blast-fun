import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { registerHooks } from "node:module";
import test from "node:test";
import {
  installTestDom,
  testEvent,
  waitFor,
} from "../../../../../test/fixtures/social/test-dom.ts";
import {
  createTestQueryClient,
  withQueryClient,
} from "#web/lib/query/test-client.ts";
import { onlineManager } from "@tanstack/react-query";
import { shortDollars } from "@blast/core/web/format.ts";
import type { PnlReplay } from "../profile/pnl-replay.ts";
import type { SaleStory } from "./feed.ts";
import {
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
const { saleExamples } = await import("./example-story.ts");
const { fillCap, saleStory } = await import("./feed.ts");
const { canPlay, valueAt } = await import("../profile/pnl-replay.ts");
const { PnlReplayArt } = await import("../profile/PnlReplayCard.tsx");
const { TradeCard } = await import("./TradeCard.tsx");
const { SaleStoryContext, TradeOwnerContext } = await import("./card-session.ts");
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
    /^@mira, PnL, all time \+\$[\d.]+M, \$SUI realized PnL \+\$684\.52, \+342\.26%, \$200\.00 became \$884\.52$/,
  );
  assert.match(art.textContent!, /RANK #01/);
  assert.doesNotMatch(art.textContent!, /0x/);
  assert.doesNotMatch(art.outerHTML, /0x/);
  assert.equal(client.getQueryCache().getAll().length, 1, "only the sale's own trades");
  assert.ok(host.querySelector('[aria-label="Download trade card"]') ?? button(host, "Retry export"));
  assert.equal(button(host, "Post on X"), undefined);

  // A stale or hidden board figure leaves the line out.
  await render(<TradeCard p={{ ...mira, pnlUsd: null }} t={accountSale} />);
  assert.equal(
    host.querySelector("svg[role=img]")!.getAttribute("aria-label"),
    "@mira, $SUI realized PnL +$684.52, +342.26%, $200.00 became $884.52",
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

const frames = (replay: PnlReplay) => (progress: number) =>
  renderToStaticMarkup(<PnlReplayArt replay={replay} progress={progress} />);
const shown = (art: string) => [...art.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(([, text]) => text!);
const marksOf = (art: string) => shown(art).filter((text) => /^(Bought|Presale|Sold) /.test(text));

test("a sale's line runs from the first buy to the sale, with both named at the row's market caps", () => {
  const { t, story } = saleExamples.one;
  const replay = saleReplay({ p: mira, t }, "@mira", story);
  const frame = frames(replay);
  assert.equal(replay.line[0]!.at, story.trades[0]!.atMs);
  assert.equal(replay.line.at(-1)!.at, t.timestampMs);
  assert.deepEqual(marksOf(frame(0)), ["Bought $59K"]);
  assert.deepEqual(marksOf(frame(0.99)), ["Bought $59K"], "the sale is not told before the line reaches it");
  assert.deepEqual(marksOf(frame(1)), ["Bought $59K", "Sold $128K"]);
  assert.equal(shortDollars(fillCap(t.costUsd, t.amount, story.supply)!), "$59K");
  assert.equal(shortDollars(fillCap(t.usd, t.amount, story.supply)!), "$128K");
  assert.doesNotMatch(frame(0.5), /116\.95|233\.90|433\.90|PnL, all time/);
  assert.match(frame(1), /\+116\.95%.*\$200\.00 became \$433\.90/);
  assert.doesNotMatch(frame(1), /1h price|Avg entry/);
  assert.match(frame(1), /aria-label="[^"]*Bought \$59K market cap\. Sold \$128K market cap"/);
});

test("every buy and earlier sale is marked, and only several buys draw the average entry", () => {
  const { five, part, presale, crowd, loss } = saleExamples;
  const draw = ({ t, story }: typeof five) => frames(saleReplay({ p: mira, t }, "@mira", story))(1);
  assert.equal(draw(five).match(/>B<\/text>/g)!.length, 5);
  assert.deepEqual(marksOf(draw(five)), ["Bought $21K", "Sold $214K"]);
  assert.match(draw(five), />Avg entry \$31K</);
  assert.equal(draw(part).match(/>S<\/text>/g)!.length, 2, "the earlier sale is a mark too");
  assert.match(draw(part), /\$91\.03 became \$335\.16/, "the money is this one sale's");
  assert.deepEqual(marksOf(draw(presale)), ["Presale $20K", "Sold $1.24M"]);
  assert.deepEqual(marksOf(draw(loss)), ["Bought $88K", "Sold $33.5K"]);
  const ladder = saleReplay({ p: mira, t: crowd.t }, "@mira", crowd.story);
  assert.equal(ladder.marks.length, 24);
  assert.deepEqual([ladder.marks[0]!.word, ladder.marks.at(-1)!.word], ["Bought", "Sold"]);
  assert.equal(draw(crowd).match(/>[BS]<\/text>/g)!.length, 2, "a crowd between the two named marks is dots");
});

test("a round longer than the read never calls its first buy the average", () => {
  const { t, story } = saleExamples.part;
  const [buy, earlier, sold] = story.trades;
  const step = (sold!.atMs - buy!.atMs) / 99;
  const sales = Array.from({ length: 98 }, (_, i) => ({ ...earlier!, atMs: buy!.atMs + Math.round(step * (i + 1)) }));
  const costUsd = String(Number(t.costUsd) * 2);
  const replay = saleReplay({ p: mira, t: { ...t, costUsd } }, "@mira", { ...story, trades: [buy!, ...sales, sold!] });
  assert.deepEqual(marksOf(frames(replay)(1)), ["Bought $44K", "Sold $162K"]);
  assert.equal(shortDollars(replay.entry!), "$88K");
});

test("an earlier sale without a price sits on the line, with no figure made up for it", () => {
  const { t, story } = saleExamples.part;
  const trades = story.trades.map((trade, i) => (i === 1 ? { ...trade, usd: null } : trade));
  const { line, marks } = saleReplay({ p: mira, t }, "@mira", { ...story, trades });
  assert.equal(marks[1]!.value, valueAt(line, marks[1]!.at));
});

test("without both the first buy and the sale the card keeps its two amounts and names no buy", () => {
  const { t, story } = saleExamples.one;
  const [buy, sold] = story.trades;
  const broken: (SaleStory | null)[] = [
    null,
    { ...story, trades: [] },
    { ...story, trades: [sold!] },
    { ...story, points: story.points.slice(5) },
    { ...story, supply: "0" },
    { ...story, trades: [{ ...buy!, atMs: sold!.atMs }, sold!] },
  ];
  for (const read of broken) {
    const replay = saleReplay({ p: mira, t }, "@mira", read);
    assert.deepEqual([replay.line, replay.marks], [[], []]);
    assert.equal(canPlay(replay), true);
    assert.match(frames(replay)(1), />Cost<.*>\$200\.00<.*>Sold<.*>\$433\.90</);
    assert.deepEqual(marksOf(frames(replay)(1)), []);
  }
});

test("the rank appears with the sale result and disappears on rewind, with or without a chart", () => {
  for (const story of [saleExamples.loss.story, null]) {
    const frame = frames(saleReplay({ p: { ...mira, rank: 575 }, t: saleExamples.loss.t }, "@mira", story));
    assert.match(frame(1), /RANK #575.*−53\.81%/);
    for (const progress of [0, 0.5, 0.999]) {
      const art = frame(progress);
      assert.doesNotMatch(art, /RANK #|53\.81%/);
      assert.match(art, /@mira/);
    }
  }
});

test("an opened card reads its sale once, and an API without the read leaves the two amounts", async (t) => {
  const { t: fill, story } = saleExamples.one;
  const { supply, ...answer } = story;
  const asked: string[] = [];
  let status = 200;
  let body: unknown = answer;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    if (input.startsWith("/api/social/home/market"))
      return Response.json({ coin_type: fill.coin, supply: { circulating: supply } });
    if (!input.startsWith("/api/")) return new Response(null, { status: 404 });
    asked.push(input);
    return Response.json(body, { status });
  });
  const { host, render } = await mount(t);
  await render(
    <SaleStoryContext.Provider value={saleStory}><TradeCard p={mira} t={fill} /></SaleStoryContext.Provider>,
  );
  await waitFor(() => /Bought \$59K/.test(host.querySelector("svg[role=img]")!.textContent!), "the first buy on the card");
  assert.deepEqual(asked, ["/api/social/home/smart-money?sale=1%3A2%3A3%3A13"]);

  const signal = new AbortController().signal;
  for (const old of [{ wallets: [], trades: [] }, { ...answer, sale: "9:9:9:9" }, { ...answer, points: [null] }]) {
    body = old;
    assert.equal(await saleStory(fill, signal), null, "an answer to another question is not this sale's trades");
  }
  for (status of [400, 404]) assert.equal(await saleStory(fill, signal), null);
  status = 503;
  await assert.rejects(saleStory(fill, signal), /Read failed/);
});
