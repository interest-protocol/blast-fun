import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinOrdersPlacement, CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { walletIdentityScope } = await import("#web/components/social/queries.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { publishMarket } = await import("../trade/orders/order-store.ts");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { useInspection } = await import("./trade-view.ts");
const { YouTab } = await import("./YouTab.tsx");
const { holdingOf } = await import("./wallet-in-coin.ts");

const coin = "0x" + "1".repeat(64) + "::pico::PICO", me = "0x" + "2".repeat(64);
const figures = { realized_usd: "0.00", unrealized_usd: "10.00", total_usd: "10.00" };
const wallet = (pnl: object = {}) => ({
  address: me, callsign: null,
  pnl: { scope: "indexed_sale_coins", period: "since_launch", totals: figures, history_complete: true, wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 },
    assets: [{ presale_id: null, launch_id: me, coin_type: coin, symbol: "PICO", icon_url: null, tracked_balance: "100", basis_usd: "40.00", ...figures, ...pnl }] },
  coins: [{ coin_type: coin, symbol: "PICO", decimals: 0, balance: "100", value_usd: "50.00", basis_usd: "40.00", basis_complete: true, pnl_usd: "10.00", pnl_multiple: null }],
});
const fill = (id: string, kind: string, atoms: string, usd: string) => ({
  id, digest: "5".repeat(43) + "6", timestamp_ms: "1000", kind, coin_type: coin, symbol: "PICO", decimals: 0, coin_atoms: atoms, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
  quote_atoms: "1", usd_value: usd, settlement: "wallet", venue: "blast_curve",
});
const total = (kind: string, atoms: string, usd: string, count: number) => ({ kind, decimals: 0, coin_atoms: atoms, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "1", usd_value: usd, count, gross: false });
const history = {
  address: me, scope: "indexed_blast_trades", market_through: "1", receipts_through: "1", next: null,
  trades: [fill("b", "trade_sell", "50", "30.00"), fill("a", "trade_buy", "150", "60.00")],
  summary: [total("trade_buy", "150", "60.00", 1), total("trade_sell", "50", "30.00", 1)],
};

function Supply() {
  const see = useInspection()?.seeSupply;
  useEffect(() => { see?.({ atoms: "1000", decimals: 0, circulating: false } as never); }, [see]);
  return null;
}

async function open(t: TestContext, signedIn: boolean) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), "https://blast.test");
    asked.push(pathname);
    if (pathname.endsWith("/trades")) return Response.json(history);
    return pathname.includes("/wallets/") ? Response.json(wallet()) : Response.json({}, { status: 404 });
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } }), root = createRoot(page);
  client.setQueryData(queryKeys.me.walletIdentity(walletIdentityScope({ callsign: signedIn ? "me" : null })), { address: me } as never);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); publishMarket(coin, null); });
  await act(async () => {
    root.render(withQueryClient(client, <SocialViewerProvider signedIn={signedIn} callsign="me" getAccessToken={async () => null}>
      <TradeInspection coin={coin} dev={null}><CoinPositionProvider>
        <Supply /><CoinOrdersPlacement><p data-orders="">Open orders</p></CoinOrdersPlacement><YouTab />
      </CoinPositionProvider></TradeInspection>
    </SocialViewerProvider>));
  });
  await act(async () => settleQueries(client));
  return { asked, page, figure: (name: string) => [...page.querySelectorAll("dl > div")].find(item => item.querySelector("dt")!.textContent === name)?.querySelector("dd")?.textContent };
}

test("the You tab says what the viewer holds and made, their orders, and their own trades", async t => {
  const { page, figure } = await open(t, true);
  assert.deepEqual(["You hold", "Profit", "Bought", "Sold"].map(figure), ["$50", "+$10 (+16.6%)", "$60", "$30"]);
  assert.equal(figure("Average buy MC"), "$400");
  assert.equal(page.querySelectorAll("[data-orders]").length, 1);
  assert.equal(page.querySelector("section h3")?.textContent, "Your trades2");
  assert.equal(page.querySelectorAll("ol li").length, 2);
});

test("a visitor is asked to sign in, and nothing is read for them", async t => {
  const { asked, page } = await open(t, false);
  assert.match(page.textContent!, /Sign in to see your position, orders and trades/);
  assert.deepEqual(asked.filter(path => path.includes("/wallets/")), []);
});

test("the holding is worth the page's own price, and the profit moves with it", () => {
  const live = (usd: string) => holdingOf(wallet() as never, coin, "60", { usd, atoms: "1000" });
  assert.deepEqual(live("500"), { value: "$50", profit: "+$10 (+16.6%)", tone: "up" });
  assert.deepEqual(live("800"), { value: "$80", profit: "+$40 (+66.6%)", tone: "up" });
  assert.deepEqual(live("300"), { value: "$30", profit: "−$10 (−16.6%)", tone: "down" });
  assert.equal(holdingOf(wallet({ tracked_balance: "90" }) as never, coin, "60", { usd: "800", atoms: "1000" }).profit, null, "a balance the index has not caught up with has no profit yet");
});
