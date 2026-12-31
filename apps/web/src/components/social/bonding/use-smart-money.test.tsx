import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { SMART_MONEY_PATH } from "@blast/core/modules/social/contracts/smart-money.ts";
import { SOCIAL_HOME_HOLDERS_PATH } from "@blast/core/web/contracts/coin-market.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { saveChartPreference } = await import("#web/components/launchpad/chart/chart-preferences.ts");
const { useTradeLevels } = await import("#web/components/launchpad/chart/use-trade-levels.ts");
const { CoinHolders } = await import("./CoinPeople.tsx");
const { TradeInspection } = await import("#web/components/launchpad/activity/TradeInspection.tsx");
const { nextSmartMoneyRead, useSmartMoney } = await import("./use-smart-money.ts");

const TRADES = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-trades-cetus.json", import.meta.url), "utf8"));
/** Bought and sold on the captured page. */
const TRADER: string = "0x9f33a6fc03a9dca7e431f38f3fcd5c1f2f646061aaa2b21bc22d7a760d067aac";
const listOf = (wallets: readonly string[], asOfMs = Date.now()) => Response.json({ asOfMs, wallets: wallets.map(wallet => ({ wallet, smart: true })) });

function Marked() {
  const { wallets, list } = useSmartMoney(true);
  return <output>{wallets ? wallets.map(row => row.wallet).join() : list}</output>;
}

async function mount(t: TestContext, page: React.ReactNode, serve: (path: string) => Response) {
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => serve(String(input)));
  // The list outlives a read here as it does on the site: the default of a test drops it.
  const client = createTestQueryClient({ queries: { gcTime: 60_000 } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  await act(async () => root.render(withQueryClient(client, page)));
  await act(async () => settleQueries(client));
  async function reread() {
    await act(async () => {
      await client.refetchQueries({ predicate: query => query.queryKey.includes("smart-money") });
      // The screens hear of the answer a task later.
      await settleQueries(client);
    });
  }
  return { host, reread };
}

test("a wallet leaves when two reads in a row miss it, never after one", async t => {
  let answer = ["0xa", "0xb"];
  const { host, reread } = await mount(t, <Marked />, () => listOf(answer));
  const marked = () => host.textContent;
  assert.equal(marked(), "0xa,0xb");
  answer = ["0xb"];
  await reread();
  assert.equal(marked(), "0xb,0xa", "it just traded, and the next read has it again");
  answer = ["0xa", "0xb"];
  await reread();
  assert.equal(marked(), "0xa,0xb");
  answer = ["0xb"];
  await reread();
  await reread();
  assert.equal(marked(), "0xb");
});

test("a list marks wallets for two minutes, through a failed read, and one older marks nobody", async t => {
  let answer = () => listOf(["0xa"], Date.now() - 118_500);
  const { host, reread } = await mount(t, <Marked />, () => answer());
  assert.equal(host.textContent, "0xa");
  answer = () => new Response(null, { status: 503 });
  await reread();
  assert.equal(host.textContent, "0xa", "one failed read changes nothing");
  await waitFor(() => host.textContent === "failed", "the list to pass two minutes", 5_000);
  answer = () => listOf(["0xb"]);
  await reread();
  assert.equal(host.textContent, "0xb", "a wallet of the old list is not carried into the new one");
});

test("a failed read is asked again while the list before it still counts, and an outage is asked once a minute", () => {
  const after = (dataUpdatedAt: number, errorUpdatedAt: number) => nextSmartMoneyRead({ state: { dataUpdatedAt, errorUpdatedAt, dataUpdateCount: 2, errorUpdateCount: 1 } });
  assert.equal(after(0, 1_060_000), 60_000, "nothing was ever read");
  assert.equal(after(1_000_000, 1_060_000), 20_000);
  assert.equal(after(1_000_000, 1_120_000), 60_000);
  assert.equal(after(1_060_000, 1_000_000), 60_000);
});

test("the chart and the Holders tab mark one wallet from one request", async t => {
  // jsdom lays nothing out, so here every row that is observed is in view.
  const observer = globalThis.IntersectionObserver;
  type Entry = Readonly<{ target: Element; isIntersecting: boolean }>;
  globalThis.IntersectionObserver = class extends observer {
    readonly tell: (entries: readonly Entry[]) => void;
    constructor(tell: (entries: readonly Entry[]) => void) { super(() => {}); this.tell = tell; }
    observe(target: Element) { queueMicrotask(() => this.tell([{ target, isIntersecting: true }])); }
  } as unknown as typeof IntersectionObserver;
  t.after(() => { globalThis.IntersectionObserver = observer; });
  // The chart marks nobody until its viewer asks for Smart Money.
  saveChartPreference("smart-money", "on");
  const pool: string = TRADES.trades[0].pool_key;
  function Chart() {
    const levels = useTradeLevels({ quoteDecimals: 9, memeDecimals: 6, marketCap: false, expected: null, pool, from: null });
    return <output>{levels?.result?.levels.map(level => level.group + " " + level.side).join()}</output>;
  }
  const coinType = `0x${"5a".repeat(32)}::bell::BELL`;
  const holder = { actor: { type: "address", address: TRADER, short: "0x9f33…7aac" }, balance: "5000000", share_bps: 500, value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, why: null };
  let lists = 0;
  const { host } = await mount(t, <TradeInspection coin={null} dev={null}><Chart /><CoinHolders coin={{ coinType, launchId: null, symbol: "BELL" }} /></TradeInspection>, path => {
    if (path.startsWith(SMART_MONEY_PATH)) { lists++; return listOf([TRADER]); }
    if (path.startsWith(SOCIAL_HOME_HOLDERS_PATH)) return Response.json({ coin_type: coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, holders: [holder], next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 } });
    const provenance = { ...TRADES.provenance, observed_ms: Date.now(), timestamp_ms: Date.now(), lag_ms: 0 };
    if (path.endsWith("/status")) return Response.json({ provenance });
    return path.includes("/pools/") ? Response.json({ ...TRADES, provenance }) : Response.json({}, { status: 404 });
  });
  assert.match(host.querySelector("output")?.textContent ?? "", /Smart Money buy,Smart Money sell/);
  assert.ok(host.querySelector('[data-wallet-label="smart-money"]'), "the Holders row carries the tag: " + host.textContent);
  assert.equal(lists, 1);
});
