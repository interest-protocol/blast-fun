import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { allInView } from "../../../../test/fixtures/lib/in-view.testing.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeFilters } = await import("./TradeFilters.tsx");
const { FoundTrades, useSearchesTrades } = await import("./FoundTrades.tsx");
const { askTradesAgain } = await import("./pad-trades.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

const launch = "0x" + "a".repeat(64), dev = "0x" + "1".repeat(64), other = "0x" + "2".repeat(64);
const units = { symbol: "PICO", decimals: 0, quote: { symbol: "SUI", decimals: 9 } };
const trade = (checkpoint: number, more: object = {}) => ({
  cursor: `${checkpoint}-1-0`, timestamp_ms: 1_000 + checkpoint, digest: "d" + checkpoint, venue: "curve", trader: dev, side: "sell", quote_amount: "10", coin_amount: "100",
  amount_usd: "50.00", action: "sell_part", sold_bps: "5000", held: "100", labels: ["dev"], history_known: true, ...more,
});

function Table({ head }: Readonly<{ head: string }>) {
  return useSearchesTrades() ? <FoundTrades headOf={() => head} units={units} explorer={null} sample={[]} /> : <p>The page’s own trades</p>;
}

/** `whose`: who made each trade, by the server; a refusal where it cannot say. */
async function open(t: TestContext, answer: (query: URLSearchParams) => Response, whose: () => Response = () => Response.json(null)) {
  askTradesAgain();
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname.endsWith("/trader")) return whose();
    if (!url.pathname.endsWith("/trades")) return Response.json({}, { status: 404 });
    asked.push(url.search);
    return answer(url.searchParams);
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); askTradesAgain(); });
  const render = (head: string) => act(async () => {
    root.render(withQueryClient(client, <TradeInspection coin={null} launch={launch} dev={dev}><TradeFilters active /><Table head={head} /></TradeInspection>));
    await settleQueries(client);
  });
  await render("9:1:0:0");
  return {
    asked, render, text: () => page.textContent!.replace(/\s+/g, " "), rows: () => [...page.querySelectorAll("ol li")].map(row => row.getAttribute("data-stat")),
    press: (name: string) => act(async () => {
      [...page.querySelectorAll<HTMLElement>("button")].find(button => (button.getAttribute("aria-label") ?? button.textContent) === name)!.click();
      await settleQueries(client);
    }),
  };
}

// Each test is a visit of its own: a list opens again as it was left.
test.beforeEach(() => window.history.replaceState(null, "", "/"));

test("a filter is answered from the coin's whole history, with what each trade was to its wallet", async t => {
  allInView(t);
  const { asked, press, rows, text } = await open(t, query => Response.json(query.get("label") === "dev" ? { trades: [trade(3), trade(1)], next_before: null } : { trades: [], next_before: null }));
  assert.match(text(), /own trades/);
  assert.equal(asked.length, 0, "nothing is read before a filter is on");
  await press("Dev");
  assert.match(asked[0]!, /label=dev/);
  assert.match(asked[0]!, /min_usd=1&|min_usd=1$/);
  assert.deepEqual(rows(), ["3:1:0:0", "1:1:0:0"]);
  await waitFor(() => /Sold half holds \$50/.test(text()), "what it was to a wallet nobody has a name for");
  await press("Dev");
  assert.match(text(), /own trades/);
});

// Fails if a trade whose maker could not be looked up says what that wallet holds or made.
test("a trade nobody could say whose it is shows its wallet and the trade, and nothing they hold", async t => {
  allInView(t);
  const { press, rows, text } = await open(t, () => Response.json({ trades: [trade(3)], next_before: null }), () => Response.json({}, { status: 503 }));
  await press("Dev");
  assert.equal(rows().length, 1);
  assert.match(text(), /0x1111…1111Sell\$50/);
  assert.doesNotMatch(text(), /Sold half|holds/);
});

test("older trades that match are read page by page until the first rows are full", async t => {
  const { asked, press, rows } = await open(t, query => {
    const before = Number(query.get("before")?.split("-")[0] ?? 7);
    return Response.json({ trades: [trade(before - 1), trade(before - 2, { side: "buy", action: "buy_more" })], next_before: before > 3 ? `${before - 2}-1-0` : null });
  });
  await press("Dev");
  await press("Dev");
  await press("Dev");
  assert.deepEqual(rows(), ["6:1:0:0", "5:1:0:0", "4:1:0:0", "3:1:0:0", "2:1:0:0", "1:1:0:0"]);
  assert.equal(new Set(asked).size, asked.length, "no page is asked for twice");
});

test("a server that does not keep every trade leaves the page's own list to filter", async t => {
  const { press, text } = await open(t, () => Response.json({ error: {} }, { status: 400 }));
  await press("Dev");
  assert.match(text(), /own trades/);
});

test("nobody's trades show under a filter the server did not answer for them", async t => {
  const { press, rows, text } = await open(t, query => Response.json({ trades: query.get("side") === "buy" ? [] : [trade(3), trade(2, { trader: other, labels: [] })], next_before: null }));
  await press("Sells");
  assert.equal(rows().length, 2);
  await press("Buys");
  assert.deepEqual(rows(), []);
  assert.match(text(), /No matching trades/);
});
