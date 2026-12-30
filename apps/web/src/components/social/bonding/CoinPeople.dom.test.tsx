import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { SOCIAL_HOME_HOLDERS_PATH } from "@blast/core/web/contracts/coin-market.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("#web/components/launchpad/activity/TradeInspection.tsx");
const { CoinHolders, CoinTraders } = await import("./CoinPeople.tsx");
const { askAgain } = await import("./coin-people.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

const LAUNCH = "0x" + "1".repeat(64);
const coin = { coinType: LAUNCH + "::pico::PICO", launchId: LAUNCH, symbol: "PICO", decimals: 6 };
const wallet = (n: number) => "0x" + String(n).padStart(4, "7").repeat(16);
const person = (n: number, more: object = {}) => ({ address: wallet(n), balance: "1000000", value_usd: String(1_000 - n), share_bps: "10", profit_usd: "5", profit_bps: "100", ...more });

async function open(t: TestContext, node: React.ReactNode, answer: (url: URL) => Response) {
  askAgain();
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (!/\/pads\/|\/holders$/.test(url.pathname)) return Response.json({}, { status: 404 });
    asked.push(url.pathname.split("/").at(-1) + url.search);
    return answer(url);
  });
  const page = dom.document.createElement("div");
  dom.document.body.append(page);
  const client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); });
  await act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} dev={null}>{node}</TradeInspection>)));
  await act(async () => settleQueries(client));
  return {
    asked, text: () => page.textContent!.replace(/\s+/g, " "), rows: () => [...page.querySelectorAll("ol li")],
    press: (name: string) => act(async () => {
      [...page.querySelectorAll<HTMLElement>("button")].find(button => (button.getAttribute("aria-label") ?? button.textContent)!.startsWith(name))!.click();
      await settleQueries(client);
    }),
  };
}

test("holders open largest first; a column name puts the whole list in its order, and again turns it over", async t => {
  const { asked, press, rows } = await open(t, <CoinHolders coin={coin} />, () => Response.json({ holders: [person(1), person(2)], total: 2, next_offset: null }));
  assert.equal(rows().length, 2);
  assert.match(asked.at(-1)!, /^holders\?sort=value/);
  await press("Profit");
  assert.match(asked.at(-1)!, /sort=profit/);
  assert.doesNotMatch(asked.at(-1)!, /order=asc/);
  await press("Profit");
  assert.match(asked.at(-1)!, /sort=profit.*order=asc/);
});

// Fails if choosing a filter blanks the list while its answer is on the way, or says there are no holders when a filter left none.
test("a filter keeps the list until its own answer, and says what was not found", async t => {
  const { asked, press, text } = await open(t, <CoinHolders coin={coin} />, url => Response.json(
    url.searchParams.get("pnl") === "loss" ? { holders: [], total: 0, next_offset: null } : { holders: [person(1)], total: 1, next_offset: null }));
  await press("At a loss");
  assert.match(asked.at(-1)!, /pnl=loss/);
  assert.match(text(), /Nobody is at a loss/);
  await press("All");
  assert.doesNotMatch(text(), /Nobody is at a loss/);
});

// Fails if a server from before these reads leaves Holders empty, or offers an order that answer cannot be put in.
test("a server that cannot sort yet still shows the count, with nothing to sort or filter by", async t => {
  const now = Date.now();
  const { asked, rows, text } = await open(t, <CoinHolders coin={coin} />, url => url.pathname === SOCIAL_HOME_HOLDERS_PATH
    ? Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 },
      holders: [{ actor: { type: "address", address: wallet(1), short: "0x7771…7771" }, balance: "5000000", share_bps: 500, value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, average_buy_usd: null, why: null }] })
    : Response.json({}, { status: 404 }));
  assert.equal(rows().length, 1);
  assert.equal(asked.filter(path => path.startsWith("holders?sort")).length, 1);
  assert.doesNotMatch(text(), /In profit/);
  assert.equal(dom.document.querySelector("button[aria-pressed]"), null);
});

test("traders open by profit over all time, and a period asks for its own ranking", async t => {
  const { asked, press, text } = await open(t, <CoinTraders coin={coin} />, url => Response.json(
    url.searchParams.get("period") === "24h" ? { traders: [], total: 0, next_offset: null } : { traders: [person(1, { rank: 1, held_bps: "0" })], total: 1, next_offset: null }));
  assert.match(asked[0]!, /^traders\?/);
  assert.match(text(), /Sold all/);
  await press("24h");
  assert.match(asked.at(-1)!, /period=24h/);
  assert.match(text(), /Nobody traded in this period/);
});

test("a read that failed says so and can be tried again", async t => {
  let down = true;
  const { press, rows, text } = await open(t, <CoinTraders coin={coin} />, () => down ? new Response(null, { status: 503 }) : Response.json({ traders: [person(1, { rank: 1 })], total: 1, next_offset: null }));
  assert.match(text(), /Top traders could not load/);
  down = false;
  await press("Retry");
  assert.equal(rows().length, 1);
});
