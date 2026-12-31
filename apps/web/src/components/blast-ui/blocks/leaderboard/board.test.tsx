import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import {
  installTestDom,
  setInputValue,
  testEvent,
  waitFor,
} from "../../../../../test/fixtures/social/test-dom.ts";
import type {
  HomeTrader,
  HomeTradersPage,
} from "@blast/core/modules/social/contracts/home.ts";
import type { HomeTraderResults, TraderCoinSales, TraderSoldCoin } from "@blast/core/modules/social/contracts/trader-results.ts";
import {
  account,
  accountResults,
  board,
  longResults,
  miraResults,
  sale,
  traderSale,
} from "./example-board.ts";
import type { BoardQuery } from "./feed.ts";
import type { LiveCoins } from "./Leaderboard.tsx";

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
const { Leaderboard } = await import("./Leaderboard.tsx");
test.after(() => aliases.deregister());

async function mount(
  t: test.TestContext,
  load: (query: BoardQuery) => Promise<HomeTradersPage>,
  loadAccount: (callsign: string) => Promise<HomeTraderResults | null> = async (callsign) => accountResults(callsign),
  props: { last?: HomeTradersPage; live?: LiveCoins } = {},
) {
  // Each test is a visit of its own.
  window.history.replaceState(null, "");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () =>
    root.render(<Leaderboard load={load} loadAccount={loadAccount} {...props} />),
  );
  return host;
}
const click = (node: Element) =>
  act(async () => {
    node.dispatchEvent(testEvent("click"));
  });
async function type(host: HTMLElement, text: string, enter = false) {
  const input = host.querySelector<HTMLInputElement>("input[type=search]")!;
  await act(async () => {
    setInputValue(input, text);
    input.dispatchEvent(testEvent("input"));
  });
  if (enter)
    await act(async () => {
      input.dispatchEvent(testEvent("keydown", { key: "Enter" }));
    });
}
// The board refreshes a minute after its last read, or on a return to the tab.
// Each call moves the clock two minutes past the last, wherever the previous
// read scheduled its next one.
let skew = 0;
async function refreshNow() {
  const now = Date.now;
  skew += 120_000;
  const ahead = skew;
  Date.now = () => now() + ahead;
  try {
    await act(async () => {
      document.dispatchEvent(testEvent("visibilitychange"));
    });
  } finally {
    Date.now = now;
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
const page = (
  traders: readonly HomeTrader[],
  extra: Partial<HomeTradersPage> = {},
): HomeTradersPage => ({
  ...board,
  total: traders.length,
  global_total: traders.length,
  traders,
  ...extra,
});
const alerts = (host: HTMLElement) =>
  [...host.querySelectorAll('[role="alert"]')].map((n) => n.textContent ?? "");

test("ranks accounts all time, with the podium, holdings and a dated stale figure", async (t) => {
  const host = await mount(t, async () => board);
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "podium");
  const podium = [...host.querySelectorAll("[data-place]")]
    .slice(0, 3)
    .map((n) => n.getAttribute("data-stat"));
  assert.deepEqual(podium, ["c:mira", "c:long_leaderboard_nm", "c:kai"]);
  assert.match(
    host.querySelector("header")!.textContent!,
    /All time: realized \+ unrealized across linked wallets/,
  );
  assert.equal(host.querySelector("[data-page-head] [role=status]"), null);
  const labels = host.querySelector('[class*="labels"]')!;
  assert.equal(labels.getAttribute("aria-hidden"), "true");
  assert.match(labels.textContent!, /Account/);
  assert.doesNotMatch(labels.textContent!, /Trades|Wins/);
  const score = [...labels.children].at(-1)!;
  assert.equal(score.textContent, "PnL, all time");
  assert.equal(
    score.getAttribute("title"),
    "Realized + unrealized across linked wallets on Blast coins, in USD",
  );
  const list = host.querySelector('ul[aria-label="Accounts"]')!;
  // Five account rows, the hidden labels row and the (closed) account-detail panel: the list holds only items.
  assert.equal(list.querySelectorAll(':scope > li[data-stat]').length, 5);
  assert.equal(list.querySelectorAll(':scope > li').length, 7);
  assert.equal(list.querySelectorAll(':scope > :not(li)').length, 0);
  assert.equal(host.querySelector('[class*="total"]')!.getAttribute("role"), "status");
  assert.match(host.textContent!, /8 accounts/);
  const solstice = host.querySelector('[data-stat="c:solstice"]')!;
  assert.match(solstice.textContent!, /^Rank 4/);
  assert.match(solstice.textContent!, /Solstice Capital@solstice/);
  assert.match(solstice.textContent!, /\$PIP\+3 and 3 more holdings/);
  assert.match(host.querySelector('[data-stat="c:quiet"]')!.textContent!, /No coins/, "an account without coins says so, never an empty place");
  assert.equal(solstice.querySelector("strong")?.getAttribute("title"), "+$123,456.78");
  assert.doesNotMatch(solstice.textContent!, /as of/);
  const stale = new Date(board.traders[4]!.pnl_as_of_ms!)
    .toISOString()
    .slice(11, 16);
  assert.match(
    host.querySelector('[data-stat="c:blezzed"]')!.textContent!,
    new RegExp("as of " + stale + " UTC"),
  );
  assert.match(
    host.querySelector('[data-stat="c:nightowl"]')!.textContent!,
    /as of Dec 13, 08:00 UTC/,
  );
  const loss = host.querySelector('[data-stat="c:rekt"] strong')!;
  assert.equal(loss.getAttribute("title"), "−$1,230.75");
  assert.match(loss.className, /loss/);
  assert.doesNotMatch(host.textContent!, /Updates every minute/);
});

test("ties share their rank, a null rank or figure reads as a dash, and only gains take the podium", async (t) => {
  const traders = [
    account(1, "alpha", "100.00"),
    account(1, "bravo", "100.00"),
    account(3, "charlie", "50.00"),
    account(4, "delta", "10.00"),
    account(4, "echo", "10.00"),
    account(6, "flat", "-0.00"),
    account(7, "foxtrot", "1.00", {
      rank: null,
      portfolio: { public: true, value_usd: null, pnl_usd: null },
      pnl_as_of_ms: undefined,
    }),
  ];
  let answer = page(traders);
  const host = await mount(t, async () => answer);
  await waitFor(() => host.querySelector('[data-stat="c:alpha"]'), "podium");
  const place = (key: string) =>
    host.querySelector('[data-stat="' + key + '"] [class*="place"]')!;
  assert.equal(place("c:alpha").textContent, "Rank #1, tied");
  assert.equal(place("c:bravo").getAttribute("title"), "Tied for #1");
  assert.equal(place("c:charlie").textContent, "Rank #3");
  assert.match(host.querySelector('[data-stat="c:delta"]')!.textContent!, /^Rank 4, tied/);
  const flat = host.querySelector('[data-stat="c:flat"] strong')!;
  assert.equal(flat.textContent, "$0.00");
  assert.doesNotMatch(flat.className, /gain|loss/);
  const unranked = host.querySelector('[data-stat="c:foxtrot"]')!;
  assert.match(unranked.textContent!, /^—/);
  assert.equal(unranked.querySelector("strong")!.textContent, "—");
  assert.match(unranked.querySelector("strong")!.className, /unknown/);
  assert.doesNotMatch(unranked.textContent!, /as of/);

  // The leader is announced only when one account alone holds rank 1.
  answer = page([account(1, "alpha", "100.00"), account(2, "bravo", "90.00")]);
  await refreshNow();
  await waitFor(() => !host.querySelector('[data-stat="c:charlie"]'), "sole leader");
  answer = page(traders);
  await refreshNow();
  await waitFor(() => host.querySelector('[data-stat="c:charlie"]'), "tie again");
  assert.doesNotMatch(host.textContent!, /took the lead/);
  answer = page([account(1, "bravo", "120.00"), account(2, "alpha", "100.00")]);
  await refreshNow();
  await waitFor(() => /@bravo took the lead/.test(host.textContent!), "takeover");

  answer = page([account(1, "down", "-5.00"), account(2, "worse", "-9.00")]);
  await refreshNow();
  await waitFor(() => host.querySelector('[data-stat="c:down"]'), "losses");
  assert.equal(host.querySelector('[class*="stage"]'), null);
  assert.ok(host.querySelector('li[data-stat="c:down"]'));
});

test("search is debounced, names its term when empty, and every page is reachable", async (t) => {
  const asked: BoardQuery[] = [];
  const host = await mount(t, async (query) => {
    asked.push(query);
    if (query.search === "nobody")
      return page([], { search: "nobody", global_total: 120 });
    if (query.search)
      return page([board.traders[2]!], { search: query.search, global_total: 120 });
    return page(
      query.page === 1
        ? board.traders
        : [account(51, "fiftyone", "12.00"), account(52, "fiftytwo", "1.00")],
      { page: query.page, total: 120, global_total: 120 },
    );
  });
  await waitFor(() => host.querySelector("nav[aria-label='Pages of accounts']"), "pager");
  assert.match(host.textContent!, /120 accounts/);
  await click(host.querySelector("[aria-label='Next page']")!);
  await waitFor(() => host.querySelector('[data-stat="c:fiftyone"]'), "page 2");
  assert.deepEqual(asked.at(-1), { search: "", page: 2 });
  assert.equal(host.querySelector('[class*="stage"]'), null);

  await type(host, "  kai ");
  assert.equal(asked.at(-1)!.search, "");
  await waitFor(() => host.querySelector('[data-stat="c:kai"]'), "search result");
  assert.deepEqual(asked.at(-1), { search: "kai", page: 1 });
  assert.match(host.textContent!, /1 of 120 accounts/);
  assert.equal(host.querySelector('[class*="stage"]'), null);

  // Enter searches at once, without the debounce.
  await type(host, "nobody", true);
  assert.deepEqual(asked.at(-1), { search: "nobody", page: 1 });
  const empty = await waitFor(
    () => host.querySelector('[role="status"][class*="empty"]'),
    "search empty state",
  );
  assert.match(empty.textContent!, /No accounts match “nobody”/);
  // The always-mounted count announces the miss too.
  assert.match(host.querySelector('[role="status"][class*="total"]')!.textContent!, /^0 of [\d,]+ accounts$/);
  await click(
    [...empty.querySelectorAll("button")].find((b) => b.textContent === "Clear search")!,
  );
  assert.deepEqual(asked.at(-1), { search: "", page: 1 });
  assert.equal(host.querySelector<HTMLInputElement>("input[type=search]")!.value, "");
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "unsearched board");
});

test("the search stays mounted while rows and the podium wait for the requested ranking", async (t) => {
  const first = deferred<HomeTradersPage>();
  const filtered = deferred<HomeTradersPage>();
  const cleared = deferred<HomeTradersPage>();
  const reads = [first, filtered, cleared];
  const host = await mount(t, () => reads.shift()!.promise);
  const search = host.querySelector<HTMLInputElement>("input[type=search]")!;
  const pending = () => host.querySelector('[aria-label="Loading leaderboard"]');
  assert.ok(search);
  assert.equal(pending()?.querySelectorAll("[data-place]").length, 3);
  assert.ok(pending()?.querySelector('[class*="entry"]'));
  await act(async () => first.resolve(board));
  assert.equal(pending(), null);
  assert.ok(host.querySelector('[aria-label="Podium"]'));

  await type(host, "kai");
  assert.equal(reads.length, 2, "the draft does not bypass the debounce");
  assert.ok(pending());
  assert.equal(host.querySelector("[data-place]"), null);
  assert.equal(host.querySelector("[data-stat]"), null);
  assert.doesNotMatch(host.textContent!, /8 accounts/);
  await waitFor(() => reads.length === 1, "search read");
  await act(async () => filtered.resolve(page([board.traders[2]!], { search: "kai", global_total: 8 })));
  assert.match(host.textContent!, /1 of 8 accounts/);

  await type(host, "", true);
  assert.equal(pending()?.querySelectorAll("[data-place]").length, 3);
  assert.equal(host.querySelector("[data-stat]"), null);
  assert.doesNotMatch(host.textContent!, /1 of 8 accounts/);
  await act(async () => cleared.resolve(board));
  assert.equal(pending(), null);
  assert.equal(host.querySelector("input[type=search]"), search);
  assert.ok(host.querySelector('[aria-label="Podium"]'));
});

test("a slow answer to an older query never replaces the newer one", async (t) => {
  const slow = deferred<HomeTradersPage>();
  const host = await mount(t, async (query) => {
    if (query.search === "a") return slow.promise;
    if (query.search === "kai") return page([board.traders[2]!], { search: "kai" });
    return board;
  });
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "board");
  await type(host, "a", true);
  await type(host, "kai", true);
  await waitFor(() => host.querySelector('[data-stat="c:kai"]'), "newer answer");
  await act(async () => slow.resolve(page([board.traders[0]!], { search: "a" })));
  await act(async () => {});
  assert.ok(host.querySelector('[data-stat="c:kai"]'));
  assert.equal(host.querySelector('[data-stat="c:mira"]'), null);
});

test("a page past the end shows the page the server answered", async (t) => {
  const host = await mount(t, async (query) =>
    query.page === 1
      ? page(board.traders, { total: 250, global_total: 250 })
      : page([account(101, "last", "1.00")], { page: 3, total: 120, global_total: 120 }),
  );
  await waitFor(() => host.querySelector("[aria-label='Page 5']"), "five pages");
  await click(host.querySelector("[aria-label='Page 5']")!);
  await waitFor(() => host.querySelector('[data-stat="c:last"]'), "clamped page");
  assert.equal(host.querySelector('[aria-current="page"]')!.textContent, "3");
  assert.equal(host.querySelector("[aria-label='Page 5']"), null);
  assert.equal(
    host.querySelector<HTMLButtonElement>("[aria-label='Previous page']")!.disabled,
    false,
  );
});

test("a return draws the last ranking at once, then the new one in its place", async (t) => {
  const answer = Promise.withResolvers<HomeTradersPage>();
  const host = await mount(t, () => answer.promise, undefined, { last: page(board.traders) });
  assert.ok(host.querySelector('[data-stat="c:mira"]'), "the last ranking is there before any answer");
  assert.equal(host.querySelector('[aria-label="Loading leaderboard"]'), null);
  await act(async () => answer.resolve(page(board.traders.slice(1))));
  await waitFor(() => !host.querySelector('[data-stat="c:mira"]'), "the new ranking");
});

test("a failure belongs to its query: first load, refresh and a new page", async (t) => {
  let mode: "fail" | "ok" | "hang" = "fail";
  const host = await mount(t, async (query) => {
    if (mode === "fail") throw Error("Unavailable");
    if (mode === "hang" && query.page === 2) return new Promise(() => {});
    return page(board.traders, { total: 120, global_total: 120 });
  });
  await waitFor(() => alerts(host).length, "first-load failure");
  assert.match(alerts(host)[0]!, /Can’t load rankings/);

  mode = "ok";
  await click(host.querySelector('[role="alert"] button')!);
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "retry");
  assert.deepEqual(alerts(host), []);

  mode = "fail";
  await refreshNow();
  await waitFor(() => alerts(host).length, "refresh failure");
  assert.match(alerts(host)[0]!, /Couldn’t refresh/);
  assert.match(host.textContent!, /Last updated/);
  assert.ok(host.querySelector('[data-stat="c:mira"]'), "rows stay");

  // Asking the next page while it is in flight shows the old rows, pending.
  mode = "hang";
  await click(host.querySelector("[aria-label='Next page']")!);
  assert.deepEqual(alerts(host), []);
  assert.doesNotMatch(host.textContent!, /Can’t|Couldn’t|Last updated/);
  assert.equal(
    host.querySelector<HTMLButtonElement>("[aria-label='Next page']")!.disabled,
    true,
  );
  assert.ok(host.querySelector('[data-stat="c:mira"]'));

  // A search that fails replaces the rows with its own error.
  mode = "fail";
  await type(host, "kai", true);
  await waitFor(() => alerts(host).length, "failed search");
  assert.match(alerts(host)[0]!, /Can’t load accounts/);
  assert.equal(host.querySelector('[data-stat="c:mira"]'), null);
});

// Answers the reads of single sales; the profile read for an X handle fails.
function mockSales(
  t: test.TestContext,
  answer: (coin: string) => TraderCoinSales | null,
) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(String(input), "http://127.0.0.1");
    const coin = url.searchParams.get("coin");
    if (!coin || !url.searchParams.has("results")) return new Response("{}", { status: 404 });
    asked.push(url.pathname + url.search);
    const sales = answer(coin);
    return Response.json(sales, { status: sales ? 200 : 503 });
  });
  return asked;
}
const buttonNamed = (root: Element, text: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent === text);
const tab = (root: Element, text: string) =>
  [...root.querySelectorAll('[role="tab"]')].find((b) => b.textContent!.startsWith(text))!;
const rows = (root: Element) =>
  [...root.querySelectorAll("article")].map((n) => n.getAttribute("aria-label"));
const columns = (root: Element) =>
  [...root.querySelectorAll('[class*="columns"] > span')].map((n) => n.textContent);
async function openTrades(host: HTMLElement, name: string, callsign: string) {
  await waitFor(() => host.querySelector('[data-stat="c:' + callsign + '"]'), "board");
  await click(host.querySelector('[aria-label="Trades for ' + name + '"]')!);
  return waitFor(
    () => host.querySelector('section[aria-label="Trades by @' + callsign + '"]'),
    "trades of " + callsign,
  );
}

test("opening a row keeps its trigger while its results load, and says when there are none yet", async (t) => {
  const read = deferred<null>();
  const host = await mount(t, async () => board, () => read.promise);
  const trigger = host.querySelector('[aria-label="Trades for Solstice Capital"]')!;
  await click(trigger);
  const pending = host.querySelector('[aria-label="Loading trades"]')!;
  assert.ok(pending.querySelector('[class*="placeholder"]'));
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  await act(async () => read.resolve(null));
  assert.equal(host.querySelector('[aria-label="Loading trades"]') === null, true);
  assert.match(host.textContent!, /Trades aren’t ready yet/);
  assert.equal(host.querySelector('[aria-label="Trades for Solstice Capital"]') === trigger, true);
});

test("an opened account shows what its figure is made of: wins, losses and what it still holds", async (t) => {
  const live: LiveCoins = {
    watch: (coins) => void watched.push(coins.map((coin) => coin.symbol)),
    now: (coin) => coin.endsWith("::PIP") ? { price: "0.0104", cap: 10_400_000 } : undefined,
    pending: false,
  };
  const watched: string[][] = [];
  const host = await mount(t, async () => board, undefined, { live });
  const history = await openTrades(host, "Mira", "mira");
  // PIP is worth $2,000 more than when the lists were made: the figure and its sum follow.
  assert.deepEqual(
    ["Wins", "Losses", "Holding"].map((name) => tab(history, name).querySelector("b")!.getAttribute("title")),
    ["+$1,650,804.52", "−$30.30", "+$5,547.00"],
  );
  assert.equal(host.querySelector('[data-stat="c:mira"] strong')!.getAttribute("title"), "+$1,656,321.22");
  assert.equal(host.querySelector('[data-stat="c:kai"] strong')!.getAttribute("title"), "+$263,000.12");
  assert.deepEqual(watched, [["PIP", "MRDN", "WARP", "GIFT"]]);

  const header = history.querySelector('[class*="trader"]')!;
  assert.match(header.textContent!, /^#1MMira@mira2 wins3 coins sold1 loss/);
  assert.doesNotMatch(header.outerHTML, /0x/, "an account is named without any address");
  assert.deepEqual(rows(history), ["$ORBIT sold", "$SUI sold"]);
  assert.deepEqual(columns(history), ["Coin", "Sold on", "Avg. entry MC", "Exit MC", "Realized PnL"]);

  await click(tab(history, "Losses"));
  assert.deepEqual(rows(history), ["$LUNA sold"]);
  await click(tab(history, "Holding"));
  assert.deepEqual(columns(history), ["Coin", "Held since", "Avg. entry MC", "MC now", "Unrealized PnL"]);
  assert.deepEqual(rows(history), ["$PIP held", "$MRDN held", "$WARP held", "$GIFT held"]);
  const [pip, mrdn, warp, gift] = [...history.querySelectorAll("article")].map((n) => n.textContent!);
  assert.match(pip!, /Dec 1, 2026 1MAvg\. entry MC≈\$5\.2MCost \$5\.2KMC now\$10\.4MValue \$10\.4K\+\$5\.2K\+100%Trade$/);
  assert.match(mrdn!, /1\.4M · 400,200 received.*−\$310\.25−17\.14%/);
  assert.match(warp!, /— 1M/, "a day the history does not say is a dash");
  assert.match(gift!, /ReceivedMC now—Value \$120\.00—Trade$/);
  assert.equal(history.querySelector('article a[aria-label="Trade PIP"]')!.getAttribute("href"), history.querySelector('article a[aria-label="Open PIP on Blast"]')!.getAttribute("href"));

  await click(host.querySelector('[aria-label="Trades for Mira"]')!);
  await waitFor(() => watched.length === 2, "the closed account's prices are let go");
  assert.deepEqual(watched[1], []);
});

test("an open trader shows five coins, and the rest on a press", async (t) => {
  let total = 12;
  const host = await mount(
    t,
    async () => ({ ...board, clock_ms: board.clock_ms + skew }),
    async () => ({ ...longResults, wins: { ...longResults.wins, total } }),
  );
  const history = await openTrades(host, "Mira", "mira");
  assert.deepEqual(rows(history), ["$WIN120 sold", "$WIN110 sold", "$WIN100 sold", "$WIN90 sold", "$WIN80 sold"]);
  await click(buttonNamed(history, "Show all 12")!);
  assert.equal(rows(history).length, 12);
  assert.doesNotMatch(history.textContent!, /\d of \d/);
  const back = t.mock.method(window.HTMLElement.prototype, "scrollIntoView");
  await click(buttonNamed(history, "Show less")!);
  assert.equal(rows(history).length, 5);
  assert.equal((back.mock.calls[0]!.this as HTMLElement).querySelectorAll('[role="tab"]').length, 3, "the tabs come back into view");

  // The server sends the biggest coins of a very long list, and the line says how many are left out.
  total = 60;
  await refreshNow();
  await click(await waitFor(() => buttonNamed(history, "Show top 12"), "the longer list"));
  assert.match(history.textContent!, /12 of 60 coins/);
});

test("a trader without a picture gets the first letter of the name shown", async (t) => {
  const host = await mount(t, async () => page([
    account(1, "zed", "9.00", { name: "Nova Tiger" }),
    account(2, "quill", "8.00"),
  ]));
  const letter = (key: string) => host.querySelector('[data-stat="c:' + key + '"] [class*="walletFace"]')!.textContent;
  await waitFor(() => host.querySelector('[data-stat="c:zed"]'), "board");
  assert.deepEqual([letter("zed"), letter("quill")], ["N", "q"]);
});

test("a coin's line opens its own sales and leaves the other lines as they are", async (t) => {
  const answers: Record<string, TraderCoinSales | null> = {
    SUI: { total: 2, sales: [traderSale(0, "684.52"), traderSale(1, "120.00")] },
    // The server sends the newest sales of a long list.
    ORBIT: { total: 60, sales: Array.from({ length: 7 }, (_, n) => traderSale(n, "10.00")) },
    LUNA: null,
  };
  const asked = mockSales(t, (coin) => answers[coin.split("::")[2]!]!);
  let results = miraResults;
  const host = await mount(t, async () => ({ ...board, clock_ms: board.clock_ms + skew }), async () => results);
  const history = await openTrades(host, "Mira", "mira");
  assert.deepEqual(asked, [], "nothing is read before a coin is opened");
  const toggle = (symbol: string) => history.querySelector('[aria-label="Sales of ' + symbol + '"]')!;

  await click(toggle("SUI"));
  const sales = await waitFor(() => history.querySelector('section[aria-label="Sales of $SUI"] article')?.closest("section"), "sales");
  assert.equal(toggle("SUI").getAttribute("aria-controls"), sales.id);
  assert.deepEqual(rows(sales), ["$SUI sale", "$SUI sale"]);
  assert.match(sales.querySelector("article")!.textContent!, /Cost \$400.*Sold \$1\.1K.*171\.13%Card$/);
  assert.ok(sales.querySelector('[aria-label="Open SUI trade card"]'));
  assert.deepEqual(asked, ["/api/social/home/traders?results=mira&coin=" + encodeURIComponent(sale.coin)]);

  await click(toggle("ORBIT"));
  const long = await waitFor(() => history.querySelector('section[aria-label="Sales of $ORBIT"] article')?.closest("section"), "a long list");
  assert.equal(rows(long).length, 5);
  await click(buttonNamed(long, "Show newest 7")!);
  assert.equal(rows(long).length, 7);
  assert.match(long.textContent!, /7 of 60 sales/);
  assert.equal(rows(sales).length, 2, "the coin opened before stays open");

  // A new sale of the coin reads its list again, and the list stays while it does.
  answers.SUI = { total: 3, sales: [2, 1, 0].map((n) => traderSale(n, "1.00")) };
  const [orbit, sui] = miraResults.wins.coins;
  results = { ...miraResults, wins: { ...miraResults.wins, coins: [orbit!, { ...sui!, amount: sui!.amount + "0", sales: 3 }] } };
  await refreshNow();
  await waitFor(() => rows(sales).length === 3, "the new sale");
  assert.equal(asked.length, 3, "only that coin is read again");
  await click(tab(history, "Losses"));
  await click(tab(history, "Wins"));
  assert.equal(history.querySelector('section[aria-label^="Sales of"]') === null, true);

  await click(tab(history, "Losses"));
  await click(toggle("LUNA"));
  const again = await waitFor(() => buttonNamed(history, "Try again"), "a failed read");
  answers.LUNA = { total: 0, sales: [] };
  await click(again);
  await waitFor(() => /The sales of this coin are not listed one by one/.test(history.textContent!), "a history too long to list");
});

test("an open list behind its line is read once more, and says so when it cannot be read", async (t) => {
  const wait = globalThis.setTimeout;
  const later: (() => void)[] = [];
  t.mock.method(globalThis, "setTimeout", (run: () => void, ms?: number) => (ms === 10_000 ? later.push(run) : wait(run, ms)));
  let answer: TraderCoinSales | null = { total: 2, sales: [traderSale(1, "1.00"), traderSale(0, "1.00")] };
  const asked = mockSales(t, () => answer);
  const [orbit, line] = miraResults.wins.coins;
  const withLine = (more: Partial<TraderSoldCoin>) => ({ ...miraResults, wins: { ...miraResults.wins, coins: [orbit!, { ...line!, sales: 2, ...more }] } });
  let results = withLine({});
  const host = await mount(t, async () => ({ ...board, clock_ms: board.clock_ms + skew }), async () => results);
  const history = await openTrades(host, "Mira", "mira");
  await click(history.querySelector('[aria-label="Sales of SUI"]')!);
  const sales = await waitFor(() => history.querySelector('section[aria-label="Sales of $SUI"] article')?.closest("section"), "sales");
  const icon_url = "https://cdn.blast.fun/other.png";
  results = withLine({ icon_url });
  await refreshNow();
  assert.deepEqual([asked.length, later.length], [1, 0], "another picture of the coin is no new sale");

  // The line counts a third sale. The server still gives the answer it kept.
  results = withLine({ icon_url, amount: line!.amount + "0", sales: 3 });
  await refreshNow();
  await waitFor(() => asked.length === 2, "the new sale's read");
  answer = null;
  await act(async () => later[0]!());
  const again = await waitFor(() => buttonNamed(sales, "Try again"), "the failed read");
  assert.equal(rows(sales).length, 2, "the last list stays");
  answer = { total: 3, sales: [2, 1, 0].map((n) => traderSale(n, "1.00")) };
  await click(again);
  await waitFor(() => rows(sales).length === 3, "the whole list");
  assert.equal(buttonNamed(sales, "Try again"), undefined);
  assert.deepEqual([asked.length, later.length], [4, 1]);
});

test("the lists follow each refresh of the board until the row closes, and a refresh without lists keeps them", async (t) => {
  let answer: () => HomeTraderResults | null = () => miraResults;
  let reads = 0;
  const host = await mount(
    t,
    // Each refresh answers a new clock, as the network does.
    async () => ({ ...board, clock_ms: board.clock_ms + skew }),
    async () => {
      reads++;
      return answer();
    },
  );
  const history = await openTrades(host, "Mira", "mira");
  await click(tab(history, "Losses"));
  answer = () => ({ ...miraResults, losses: { ...miraResults.losses, usd: "-90.00" } });
  await refreshNow();
  await waitFor(() => tab(history, "Losses").textContent === "Losses −$90.00", "the new sum");
  assert.equal(tab(history, "Losses").getAttribute("aria-selected"), "true");

  answer = () => { throw Error("Unavailable"); };
  await refreshNow();
  assert.equal(tab(history, "Losses").textContent, "Losses −$90.00");
  answer = () => null;
  await refreshNow();
  assert.equal(tab(history, "Losses").textContent, "Losses −$90.00", "lists that do not add up yet do not take the last ones away");

  assert.equal(reads, 4, "one read when it opens and one for each refresh");
  await click(host.querySelector('[aria-label="Trades for Mira"]')!);
  await refreshNow();
  assert.equal(reads, 4, "a closed row reads nothing");
});

test("a trader who sold nothing opens on Holding, one with nothing says so, and a failed read can be tried again", async (t) => {
  let down = true;
  const host = await mount(t, async () => board, async (callsign) => {
    if (callsign === "kai" && down) throw Error("Unavailable");
    const results = accountResults(callsign);
    return callsign === "solstice" ? { ...results, holding: { ...results.holding, total: 41 } } : results;
  });
  const solstice = await openTrades(host, "Solstice Capital", "solstice");
  assert.equal(tab(solstice, "Holding").getAttribute("aria-selected"), "true");
  assert.match(solstice.textContent!, /1 of 41 coins$/);

  const quiet = await openTrades(host, "@quiet", "quiet");
  assert.match(quiet.textContent!, /No coins held/);

  await click(host.querySelector('[aria-label="Trades for @kai"]')!);
  const alert = await waitFor(() => host.querySelector('[role="alert"]'), "failure");
  assert.match(alert.textContent!, /Can’t load trades/);
  down = false;
  await click(alert.querySelector("button")!);
  await waitFor(() => host.querySelector('section[aria-label="Trades by @kai"]'), "second try");
});

test("Back from a trader opens the search and page the board was left on", async (t) => {
  t.after(() => window.history.replaceState(null, ""));
  const asked: BoardQuery[] = [];
  const load = async (query: BoardQuery) => { asked.push(query); return { ...board, search: query.search, page: query.page }; };
  const host = await mount(t, load);
  await act(async () => {
    window.history.replaceState({ blastListContent: { leaderboard: { search: "mira", page: 1 } } }, "");
    window.dispatchEvent(new window.PopStateEvent("popstate", { state: window.history.state }));
  });
  assert.deepEqual(asked.at(-1), { search: "mira", page: 1 });
  assert.equal(host.querySelector<HTMLInputElement>('input')?.value, "mira");
});
