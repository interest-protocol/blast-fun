import assert from "node:assert/strict";
import test from "node:test";

import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { fixtureCoinMarket, fixtureMarket } from "../../../test/fixtures/presale-pages/market-fixtures.ts";
import { installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { RouterContext } = await import("next/dist/shared/lib/router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { RouteLink } = await import("#web/components/blast-ui/NavigationLink.tsx");
const { coinsByIdsQuery } = await import("./coin-home/home-client.ts");
const { priceQuery } = await import("./prices/price-client.ts");
const { coinMarketQuery } = await import("./blast-mode/workspace/panels/coin-market-reads.ts");
const { SocialRouteFeedback } = await import("./SocialShell");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
// Node resolves Link's Pages entry; the navigation handler is shared.
const linkRouter = {
  basePath: "", route: "/", pathname: "/", query: {}, asPath: "/", isFallback: false, isReady: true, isPreview: false, isLocaleDomain: false,
  push: async () => true, replace: async () => true, prefetch: async () => {},
  reload() {}, back() {}, forward() {}, beforePopState() {}, events: { on() {}, off() {}, emit() {} },
};

const TYPE = `0x${"0".repeat(62)}c9::moon::MOON`;
const SALE = `0x${"a".repeat(64)}`;
const HELD = `0x${"b".repeat(64)}`;
const moon = { symbol: "MOON", name: "Moonshot", address: TYPE, logo: null };

test("a press starts the one read its page asks for: a curve coin by type, a graduated or held presale by its sale, a raise none", async (t) => {
  const client = createTestQueryClient();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const fetch = t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}><RouterContext value={linkRouter}><PathnameContext value="/">
    <SocialRouteFeedback>
      <RouteLink href={`/coin/${encodeURIComponent(TYPE)}`} destinationCoin={moon} prefetch={false}>Curve</RouteLink>
      <RouteLink href={`/presale/${SALE}`} destinationCoin={{ ...moon, kind: "graduated" }} prefetch={false}>Graduated</RouteLink>
      <RouteLink href={`/presale/${SALE}`} destinationCoin={moon} prefetch={false}>Raising</RouteLink>
      <RouteLink href={`/coin/${encodeURIComponent(TYPE)}`} destinationCoin={{ ...moon, presaleId: HELD }} prefetch={false}>Held</RouteLink>
    </SocialRouteFeedback>
  </PathnameContext></RouterContext></AppRouterContext></QueryProvider>));
  const press = (name: string) => act(async () => [...host.querySelectorAll("a")].find((link) => link.textContent === name)!.click());
  const reads = () => fetch.mock.calls.filter(({ arguments: [input] }) => String(input).startsWith("/api/social/home/coins?")).length;

  await press("Raising");
  assert.equal(reads(), 0);
  await press("Curve");
  assert.equal(client.isFetching(coinsByIdsQuery([TYPE], "24h", undefined, "row")), 1);
  assert.equal(reads(), 1);
  await press("Graduated");
  assert.equal(client.isFetching(coinsByIdsQuery([SALE], "24h", 100, "row")), 1);
  assert.equal(reads(), 2);
  await press("Held");
  assert.equal(client.isFetching(coinsByIdsQuery([HELD], "24h", 100, "row")), 1);
  assert.equal(reads(), 3);
});

test("a press reads the candles a pool chart opens on: a listed coin's or a listed sale's at once, any other graduated sale's once its market names the pool", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: 60_000, staleTime: 60_000 } });
  const [listed] = trackedPoolCoins();
  const row = fixtureMarket();
  const pool = { ...listed!, type: listed!.coinType };
  const saleKey = `cetus:0x${"d".repeat(64)}`;
  const homeSale = { ...row, coin_type: `0x${"0".repeat(62)}ca::star::STAR`, presale_id: HELD, lifecycle: "migrated", launched_ms: Date.now() - 86_400_000, pool_key: `bluefin:0x${"e".repeat(64)}`, quote: { type: `0x${"0".repeat(62)}cb::usd::USD`, symbol: "USD", decimals: 6 } };
  client.setQueryData(queryKeys.appHome("24h"), { as_of: { timestamp_ms: 1 }, columns: { new: [], graduating: [], graduated: [homeSale] } } as never);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const fetch = t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  await act(async () => root.render(<QueryProvider client={client}><AppRouterContext value={router}><RouterContext value={linkRouter}><PathnameContext value="/">
    <SocialRouteFeedback>
      <RouteLink href={`/coin/${encodeURIComponent(pool.type)}`} destinationCoin={{ ...moon, address: pool.type }} prefetch={false}>Listed</RouteLink>
      <RouteLink href={`/presale/${SALE}`} destinationCoin={{ ...moon, kind: "graduated" }} prefetch={false}>Graduated</RouteLink>
      <RouteLink href={`/presale/${HELD}`} destinationCoin={{ ...moon, address: homeSale.coin_type, kind: "graduated" }} prefetch={false}>On Home</RouteLink>
      <RouteLink href={`/coin/${encodeURIComponent(TYPE)}`} destinationCoin={moon} prefetch={false}>Curve</RouteLink>
    </SocialRouteFeedback>
  </PathnameContext></RouterContext></AppRouterContext></QueryProvider>));
  const press = (name: string) => act(async () => [...host.querySelectorAll("a")].find((link) => link.textContent === name)!.click());
  const candles = () => fetch.mock.calls.map(({ arguments: [input] }) => new URL(String(input), "http://localhost")).filter(({ pathname }) => pathname.endsWith("/candles"));
  const path = (key: string) => `/api/launchpad/market/pools/${key.replace(":", "/")}/candles`;

  await press("Listed");
  await waitFor(() => candles().length === 1, "the listed coin's candles", 5_000);
  assert.equal(candles()[0]!.pathname, path(pool.poolKey!));
  assert.equal(candles()[0]!.searchParams.get("interval"), "15m");
  assert.equal(candles()[0]!.searchParams.get("opening"), "1", "the edge may answer it with candles it kept");
  assert.equal(client.isFetching(priceQuery({ kind: "coin", id: quotePriceType(pool.quote.coinType), window: "1h" })), 1, "the chart waits for its rate too");
  // Just before the press: these answers are old within seconds, and a busy machine takes longer than that to get here.
  client.setQueryData(coinsByIdsQuery([SALE], "24h", 100, "row").queryKey, { coins: [{ ...row, presale_id: SALE, launched_ms: Date.now() - 86_400_000 }] } as never);
  client.setQueryData(coinMarketQuery(TYPE).queryKey, fixtureCoinMarket({ coin_type: TYPE, pool: { venue: "cetus", id: saleKey.slice("cetus:".length) } as never }));
  await press("Graduated");
  await waitFor(() => candles().length === 2, "the sale's candles", 5_000);
  assert.equal(candles()[1]!.pathname, path(saleKey));
  await press("On Home");
  await waitFor(() => candles().length === 3, "the candles of a sale Home lists", 5_000);
  assert.equal(candles()[2]!.pathname, path(homeSale.pool_key), "its reads are still out: the row named the pool");
  assert.equal(client.isFetching(priceQuery({ kind: "coin", id: quotePriceType(homeSale.quote.type), window: "1h" })), 1, "with its dollar rate");
  assert.equal(client.isFetching(coinMarketQuery(homeSale.coin_type)), 1, "and the market its page asks for");
  await press("Curve");
  await waitFor(() => client.isFetching(coinsByIdsQuery([TYPE], "24h", undefined, "row")) === 1, "the curve coin's own read");
  assert.equal(candles().length, 3, "a curve coin's candles come with its page");
});
