import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { sellAllRow } from "./sell-all-model.ts";
import type { Portfolio } from "./use-portfolio.tsx";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { environmentManager } = await import("@tanstack/react-query");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ShellPortfolioProvider } = await import("../../shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("../../shell-portfolio-context-model.ts");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { createQuickBuys } = await import("../use-home-controller.ts");
// Without this the query library takes the test for a server and never repeats a read.
environmentManager.setIsServer(() => false);

const COIN = `0x${"a".repeat(64)}::cat::CAT`;
const WALLET = `0x${"b".repeat(64)}`;
const SUI_HELD = { sui: { atoms: "100000000000", usd: null }, usdc: { atoms: "0", usd: "0.00" } };
/** The wallet as a read at `checkpoint` has it. */
const full = {
  coins: [{ coin_type: COIN, symbol: "CAT", name: "Cat", decimals: 9, icon_url: null, balance: "5000000000", presale_id: null, value_usd: "3.20", basis_usd: null, pnl_usd: null, pnl_multiple: null, basis_complete: false }],
  balances: { ...SUI_HELD, sui: { atoms: "100000000000", usd: "300.00" } }, positions: [], vesting: null, totals: null, trend: null, unavailable: [],
  commitments: { committed_usd: "0.00", claimable_usd: "0.06" },
  wallet_sync: { status: "ready", checkpoint: "9", as_of_ms: 1 }, prices_as_of_ms: 1,
} as unknown as SocialPortfolio;
/** The short read before the wallet's prices are in: only the presale money has a value. */
const short = { ...full, coins: [], balances: SUI_HELD, coin_summary: { value_usd: null, known_value_usd: "0.00", has_priced_holdings: false, today: null } } as unknown as SocialPortfolio;
/** The same with its prices: a wallet that holds six cents. */
const small = { ...short, balances: { ...SUI_HELD, sui: { atoms: "20000000", usd: "0.06" } }, commitments: { committed_usd: "0.00", claimable_usd: "0.00" }, coin_summary: { value_usd: "0.00", known_value_usd: "0.00", has_priced_holdings: false, today: null } } as unknown as SocialPortfolio;

// The signed-in wallet comes from the sign-in provider, which a test does not have.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "../use-trading-portfolio" || !context.parentURL?.endsWith("/use-portfolio.tsx")) return next(specifier, context);
    const stub = `const read = () => ({ accountId: "me", address: ${JSON.stringify(WALLET)}, portfolio: globalThis.shortRead, shellState: globalThis.shellRead ?? null, outdated: globalThis.outdatedRead === true, summaryUpdatedAt: globalThis.shortReadAt ?? 0, refresh() {}, retryHoldings() {} });
      export const useHomeWalletPortfolio = read;
      export const homeWallet = (address) => ({ address, label: "me" });`;
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
  },
});
const { usePortfolio } = await import("./use-portfolio.tsx");
const { headerWallet } = await import("#web/components/blast-ui/header-figures.ts");
hooks.deregister();

const { MarketStreamHub, coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");

const token = async () => "token";

async function home(t: TestContext, shortRead: SocialPortfolio | null, { keepPrices, ...state }: Readonly<{ shellRead?: unknown; outdatedRead?: boolean; keepPrices?: boolean }> = {}) {
  Object.assign(globalThis, { shellRead: null, outdatedRead: false, shortReadAt: 0, ...state, shortRead });
  let answer!: (response: Response) => void;
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL) => {
    if (!String(url).startsWith("/api/social/me/portfolio?")) return Response.json({});
    reads += 1;
    return new Promise<Response>((resolve) => { answer = resolve; });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const quickBuys = createQuickBuys();
  const seen: { portfolio?: Portfolio } = {};
  function Home() {
    const portfolio = usePortfolio({ quick: { pay: "sui", amount: "1", slippageBps: 100 }, quickBuys, tap: () => {}, board: null, balances: null, trading: true, keepPrices, open: keepPrices });
    useLayoutEffect(() => { seen.portfolio = portfolio; });
    return null;
  }
  const draw = () => act(async () => root.render(withQueryClient(client, <SocialViewerProvider getAccessToken={token} signedIn><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Home /></ShellPortfolioProvider></SocialViewerProvider>)));
  await draw();
  return {
    /** The next short read arrives, newer than every read before it. */
    readShort: async (next: SocialPortfolio) => {
      Object.assign(globalThis, { shortRead: next, shortReadAt: Date.now() + 1_000 });
      await draw();
    },
    seen: () => seen.portfolio!,
    reads: () => reads,
    answer: async (response: Response) => {
      await act(async () => answer(response));
      await waitFor(() => seen.portfolio?.state.status === "ready", "the wallet's full read has ended");
    },
  };
}

test("a wallet whose prices are not in yet loads, and never shows its presale money as the total", async (t) => {
  const { seen, reads, answer } = await home(t, short);
  assert.deepEqual([seen().state.status, seen().phone, seen().desktop], ["loading", null, null]);
  assert.equal(seen().balancesLoading, false, "its balances are known: a buy need not wait for a price");
  assert.equal(reads(), 1, "the prices are asked for with the wallet closed too");
  await answer(Response.json(full));
  assert.equal(seen().phone?.total, "$303.26");
});

test("a full read counts too when the short one priced nothing at all", async (t) => {
  const { seen, answer } = await home(t, { ...short, prices_as_of_ms: null } as unknown as SocialPortfolio);
  await answer(Response.json(full));
  assert.deepEqual([seen().phone?.total, seen().phone?.hasUnpricedAssets], ["$303.26", undefined]);
});

test("when the prices cannot be read there is no total, neither $0 nor the presale money alone", async (t) => {
  const { seen, answer } = await home(t, short);
  await answer(Response.json({ error: { code: "service_unavailable", message: "Try again." } }, { status: 503 }));
  assert.equal(seen().state.status, "ready");
  assert.equal(seen().phone?.total, null);
  assert.equal(seen().phone?.presaleFunds, "Presales · $0.06 claimable");
  assert.equal(seen().phone?.balances[0]?.amount, "100", "what is held still shows");
});

test("a later read without prices keeps the last full total, and says it is old once the prices fail", async (t) => {
  const { seen, reads, readShort, answer } = await home(t, short);
  await answer(Response.json(full));
  await readShort({ ...short });
  assert.deepEqual([seen().phone?.total, seen().phone?.outdated, reads()], ["$303.26", undefined, 2]);
  await answer(Response.json({ error: { code: "service_unavailable", message: "Try again." } }, { status: 503 }));
  await waitFor(() => seen().phone?.outdated === true, "the total says it is old");
  assert.equal(seen().phone?.total, "$303.26");
});

test("a really small balance shows at once", async (t) => {
  const { seen, reads } = await home(t, small);
  assert.deepEqual([seen().phone?.total, reads()], ["$0.06", 0]);
});

test("a wallet that cannot be read has no total anywhere", async (t) => {
  const { seen } = await home(t, null, { shellRead: { status: "unavailable" } });
  assert.deepEqual([seen().phone?.total, seen().desktop, headerWallet(seen().state, false).value], [null, null, null]);
});

test("a truly empty wallet says $0.00", async (t) => {
  const none = { atoms: "0", usd: "0.00" };
  const { seen } = await home(t, { ...small, balances: { sui: none, usdc: none } } as unknown as SocialPortfolio);
  assert.deepEqual([seen().phone?.total, seen().phone?.outdated, seen().desktop?.empty, headerWallet(seen().state, false).value], ["$0.00", undefined, true, "$0"]);
});

test("a refresh that failed keeps the last total and says it is old, in all three places", async (t) => {
  const { seen } = await home(t, small, { outdatedRead: true });
  assert.deepEqual([seen().phone?.total, seen().phone?.outdated, seen().desktop?.total, seen().desktop?.outdated], ["$0.06", true, "$0.06", true]);
  assert.deepEqual(headerWallet(seen().state, false), { value: "<$1", outdated: true, today: null });
});

test("a price that is only kept for the eye never ticks a coin in Sell all", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  t.after(() => { if (original) Object.defineProperty(globalThis, "WebSocket", original); else Reflect.deleteProperty(globalThis, "WebSocket"); });
  let listener!: MarketStreamListener;
  t.mock.method(MarketStreamHub.prototype, "subscribe", (request: { listener: MarketStreamListener }) => {
    listener = request.listener;
    return { state: () => "live", ready: () => true, stop() {} };
  });
  const { seen, answer } = await home(t, short, { keepPrices: true });
  await answer(Response.json(full));
  const type = coinKey(COIN)!;
  const worth = () => [Number(seen().coins?.[0]?.value_usd), seen().sellAll?.coins[0]?.usd];
  await act(async () => listener.prices?.({ checkpoint: 1, prices: [{ coin_type: type, usd_price: "2", as_of_ms: Date.now(), fresh_until_ms: Date.now() + 120_000 }] }));
  assert.deepEqual(worth(), [10, 10]);
  await act(async () => listener.prices?.({ checkpoint: 2, prices: [], lapsed: [type] }));
  assert.deepEqual(worth(), [10, null], "the page keeps the last price, and Sell all knows none");
  assert.equal(sellAllRow(seen().sellAll!.coins[0]!, { estimate: undefined }).picked, false);
  await act(async () => listener.prices?.({ checkpoint: 3, prices: [{ coin_type: type, usd_price: "3", as_of_ms: Date.now(), fresh_until_ms: Date.now() + 120_000 }] }));
  assert.deepEqual(worth(), [15, 15]);
});
