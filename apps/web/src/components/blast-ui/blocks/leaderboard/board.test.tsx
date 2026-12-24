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
import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import {
  account,
  accountSale,
  accountSample,
  accountScore,
  board,
  sample,
} from "./example-board.ts";
import type { BoardQuery } from "./feed.ts";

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
  loadAccount: (callsign: string) => Promise<SmartMoneyPage> = async () => ({
    ...sample,
    wallets: [],
  }),
  last?: HomeTradersPage,
) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () =>
    root.render(<Leaderboard load={load} loadAccount={loadAccount} last={last} />),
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
  const host = await mount(t, () => answer.promise, undefined, page(board.traders));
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

// Answers the drill-down's later reads; the profile read for an X handle fails.
function mockReads(
  t: test.TestContext,
  answer: (args: URLSearchParams) => SmartMoneyPage | Promise<SmartMoneyPage>,
) {
  const asked: URLSearchParams[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    const url = new URL(String(input), "http://127.0.0.1");
    if (!url.pathname.includes("smart-money"))
      return new Response("{}", { status: 404 });
    asked.push(url.searchParams);
    return Response.json(await answer(url.searchParams));
  });
  return asked;
}
const buttonNamed = (root: Element, text: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent === text);

test("opening a row keeps its trigger while the first trade loads", async (t) => {
  const read = deferred<SmartMoneyPage>();
  const host = await mount(t, async () => board, () => read.promise);
  const trigger = host.querySelector('[aria-label="Trades for Solstice Capital"]')!;
  await click(trigger);
  const pending = host.querySelector('[aria-label="Loading trades"]')!;
  assert.ok(pending.querySelector('[class*="placeholder"]'));
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  await act(async () => read.resolve({ ...sample, wallets: [] }));
  assert.equal(host.querySelector('[aria-label="Loading trades"]'), null);
  assert.match(host.textContent!, /No closed trades to show/);
  assert.equal(host.querySelector('[aria-label="Trades for Solstice Capital"]'), trigger);
});

test("opening an account shows its wins from the one read, named by the account alone", async (t) => {
  const reads = mockReads(t, (args) =>
    args.get("before")
      ? {
          ...accountSample("mira"),
          trades: [{ ...accountSale, position: "1:2:3:7", symbol: "ORBIT" }],
          // The same cursor again ends the history instead of looping.
          next: "cursor-1",
        }
      : accountSample("mira", "losses"),
  );
  const asked: string[] = [];
  const host = await mount(
    t,
    async () => board,
    async (callsign) => {
      asked.push(callsign);
      return accountSample(callsign, "wins", "cursor-1");
    },
  );
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "podium");
  await click(host.querySelector('[aria-label="Trades for Mira"]')!);
  const history = await waitFor(
    () => host.querySelector('section[aria-label="Trades by @mira"]'),
    "account history",
  );
  assert.deepEqual(asked, ["mira"]);
  assert.equal(reads.length, 0, "the wins come from the account read");
  const header = history.querySelector('[class*="trader"]')!;
  assert.match(header.textContent!, /^#1/);
  const name = header.querySelector('a[href="/@mira"]')!;
  assert.equal(name.textContent, "Mira");
  assert.match(header.textContent!, /Mira@mira/);
  assert.match(header.textContent!, /2 wins3 closed trades1 loss/);
  assert.match(host.textContent!, /The total counts every sale\. Some may not be listed here\./);
  assert.deepEqual(
    [...history.querySelectorAll("article")].map((n) =>
      n.getAttribute("aria-label"),
    ),
    ["$SUI sale", "$PIP sale"],
  );
  // No address, no wallet switcher and no wallet copy for an account.
  assert.doesNotMatch(history.textContent!, /0x[0-9a-f]{4}/);
  assert.doesNotMatch(history.innerHTML, /0x[0-9a-f]{64}/);
  // Nor a short one in any attribute of the header (title, aria-label, href).
  assert.doesNotMatch(header.outerHTML, /0x/);
  assert.equal(host.querySelector('[aria-label="Wallet"]'), null);
  assert.equal(host.querySelector('[aria-label="Copy wallet address"]'), null);

  await click(buttonNamed(history, "Losses")!);
  await waitFor(
    () => history.querySelector('article [class*="loss"]'),
    "losses tab",
  );
  assert.equal(reads.length, 1);
  assert.equal(reads[0]!.toString(), "callsign=mira&outcome=loss");

  await click(buttonNamed(history, "Wins")!);
  await click(buttonNamed(history, "Load older trades")!);
  await waitFor(
    () => history.querySelector('article[aria-label="$ORBIT sale"]'),
    "older wins",
  );
  assert.equal(
    reads[1]!.toString(),
    "callsign=mira&outcome=win&before=cursor-1",
  );
  assert.equal(buttonNamed(history, "Load older trades"), undefined);
  assert.ok(reads.every((args) => !args.has("wallet")));
});

test("a refresh of the board while losses load still shows them", async (t) => {
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  mockReads(t, async () => {
    await held;
    return accountSample("mira", "losses");
  });
  // Each refresh answers new row objects, as the network does.
  const host = await mount(
    t,
    async () => ({ ...board, traders: board.traders.map((r) => ({ ...r })) }),
    async (callsign) => accountSample(callsign),
  );
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "podium");
  await click(host.querySelector('[aria-label="Trades for Mira"]')!);
  const history = await waitFor(
    () => host.querySelector('section[aria-label="Trades by @mira"]'),
    "account history",
  );
  await click(buttonNamed(history, "Losses")!);
  await refreshNow();
  await act(async () => release());
  await waitFor(
    () => history.querySelector('article [class*="loss"]'),
    "losses after a refresh",
  );
});

test("a read with an address, another account or no closed trades shows the holdings", async (t) => {
  const host = await mount(
    t,
    async () => board,
    async (callsign) => {
      const page = accountSample(callsign);
      if (callsign === "kai")
        return {
          ...page,
          wallets: [
            ...page.wallets,
            { ...accountScore, callsign, wallet: "0x" + "3".repeat(64) },
          ],
        };
      if (callsign === "solstice")
        return {
          ...page,
          trades: [{ ...page.trades[0]!, callsign: "mira" }],
        };
      if (callsign === "rekt")
        return {
          ...page,
          wallets: [{ ...accountScore, callsign, wins: 0, losses: 0 }],
          trades: [],
        };
      return { ...sample, wallets: [] };
    },
  );
  await waitFor(() => host.querySelector('[data-stat="c:kai"]'), "rows");
  for (const [label, name] of [
    ["@kai", "@kai"],
    ["Solstice Capital", "Solstice Capital"],
    ["@rekt", "@rekt"],
    ["@quiet", "@quiet"],
  ] as const) {
    await click(host.querySelector('[aria-label="Trades for ' + label + '"]')!);
    const holdings = await waitFor(
      () => host.querySelector('section[aria-label="Holdings of ' + name + '"]'),
      "holdings of " + name,
    );
    assert.match(holdings.textContent!, /No closed trades to show/);
    assert.doesNotMatch(holdings.textContent!, /0x/);
    assert.equal(host.querySelector('section[aria-label^="Trades by"]'), null);
  }
  await click(host.querySelector('[aria-label="Trades for @kai"]')!);
  const holdings = await waitFor(
    () => host.querySelector('section[aria-label="Holdings of @kai"]'),
    "kai again",
  );
  assert.match(holdings.textContent!, /\$PIP/);
  assert.equal(holdings.querySelector("a")?.getAttribute("href"), "/@kai");
});
