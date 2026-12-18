import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import {
  installTestDom,
  setInputValue,
  testEvent,
  waitFor,
} from "../../../../../test/fixtures/social/test-dom.ts";
import type { HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { account, board, players, sample } from "./example-board.ts";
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
) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () =>
    root.render(<Leaderboard load={load} loadAccount={loadAccount} />),
  );
  return host;
}
const click = (node: Element) =>
  act(async () => {
    node.dispatchEvent(testEvent("click"));
  });

test("ranks accounts all time, with the podium, holdings and a dated stale figure", async (t) => {
  const host = await mount(t, async () => board);
  await waitFor(() => host.querySelector('[data-stat="c:mira"]'), "podium");
  const podium = [...host.querySelectorAll("[data-place]")]
    .slice(0, 3)
    .map((n) => n.getAttribute("data-stat"));
  assert.deepEqual(podium, ["c:mira", "c:long_leaderboard_nm", "c:kai"]);
  const labels = host.querySelector('[class*="labels"]')!;
  assert.match(labels.textContent!, /Account/);
  assert.doesNotMatch(labels.textContent!, /Trades|Wins/);
  const score = [...labels.children].at(-1)!;
  assert.equal(score.textContent, "PnL, all time");
  assert.equal(
    score.getAttribute("title"),
    "Realized + unrealized across linked wallets on Blast coins, in USD",
  );
  assert.match(host.textContent!, /7 accounts/);
  const solstice = host.querySelector('[data-stat="c:solstice"]')!;
  assert.match(solstice.textContent!, /Solstice Capital@solstice/);
  assert.match(solstice.textContent!, /\$PIP\+3/);
  assert.equal(solstice.querySelector("strong")?.getAttribute("title"), "+$123,456.78");
  assert.doesNotMatch(solstice.textContent!, /as of/);
  const stale = new Date(board.traders[4]!.pnl_as_of_ms!)
    .toISOString()
    .slice(11, 16);
  assert.match(
    host.querySelector('[data-stat="c:blezzed"]')!.textContent!,
    new RegExp("as of " + stale + " UTC"),
  );
  const loss = host.querySelector('[data-stat="c:rekt"] strong')!;
  assert.equal(loss.getAttribute("title"), "−$1,230.75");
  assert.match(loss.className, /loss/);
  assert.match(
    host.textContent!,
    /PnL, all time: realized \+ unrealized across linked wallets on Blast coins, in USD · Updates every minute/,
  );
});

test("search is debounced, names its term when empty, and every page is reachable", async (t) => {
  const asked: BoardQuery[] = [];
  const host = await mount(t, async (query) => {
    asked.push(query);
    if (query.search === "nobody")
      return {
        ...board,
        search: "nobody",
        total: 0,
        global_total: 120,
        traders: [],
      };
    if (query.search)
      return {
        ...board,
        search: query.search,
        total: 1,
        global_total: 120,
        traders: [board.traders[2]!],
      };
    return {
      ...board,
      page: query.page,
      total: 120,
      global_total: 120,
      traders:
        query.page === 1
          ? board.traders
          : [account(51, "fiftyone", "12.00"), account(52, "fiftytwo", "1.00")],
    };
  });
  await waitFor(() => host.querySelector("nav[aria-label='Pages of accounts']"), "pager");
  assert.match(host.textContent!, /120 accounts/);
  await click(host.querySelector("[aria-label='Next page']")!);
  await waitFor(() => host.querySelector('[data-stat="c:fiftyone"]'), "page 2");
  assert.deepEqual(asked.at(-1), { search: "", page: 2 });
  assert.equal(host.querySelector('[class*="stage"]'), null);

  const input = host.querySelector<HTMLInputElement>("input[type=search]")!;
  await act(async () => {
    setInputValue(input, "  kai ");
    input.dispatchEvent(testEvent("input"));
  });
  assert.equal(asked.at(-1)!.search, "");
  await waitFor(() => host.querySelector('[data-stat="c:kai"]'), "search result");
  assert.deepEqual(asked.at(-1), { search: "kai", page: 1 });
  assert.match(host.textContent!, /1 of 120 accounts/);
  assert.equal(host.querySelector('[class*="stage"]'), null);

  await act(async () => {
    setInputValue(input, "nobody");
    input.dispatchEvent(testEvent("input"));
  });
  await waitFor(
    () => /No accounts match “nobody”/.test(host.textContent!),
    "search empty state",
  );
});

test("the drill-down opens the account's busiest public wallet, else its holdings", async (t) => {
  const asked: string[] = [];
  const host = await mount(
    t,
    async () => board,
    async (callsign) => {
      asked.push(callsign);
      return callsign === "solstice"
        ? {
            ...sample,
            wallets: [
              { ...players[3]!, sells: 1, wins: 0, losses: 0 },
              { ...players[4]!, sells: 9, wins: 0, losses: 0 },
            ],
          }
        : { ...sample, wallets: [{ ...players[2]!, wallet: null }] };
    },
  );
  await waitFor(() => host.querySelector('[data-stat="c:solstice"]'), "rows");
  await click(host.querySelector('[aria-label="Trades for Solstice Capital"]')!);
  const history = await waitFor(
    () => host.querySelector('section[aria-label^="Trades by"]'),
    "wallet history",
  );
  assert.deepEqual(asked, ["solstice"]);
  assert.match(history.textContent!, /0x5555…5555/);
  assert.ok(host.querySelector('[aria-label="Wallet"]'), "wallet switcher");

  await click(host.querySelector('[aria-label="Trades for @kai"]')!);
  const holdings = await waitFor(
    () => host.querySelector('section[aria-label="Holdings of @kai"]'),
    "holdings fallback",
  );
  assert.match(holdings.textContent!, /\$PIP/);
  assert.match(holdings.textContent!, /2 closed trades on the profile/);
  assert.equal(
    holdings.querySelector("a")?.getAttribute("href"),
    "/@kai",
  );
});
