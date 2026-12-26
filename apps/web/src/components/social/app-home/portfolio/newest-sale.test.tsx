import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { forgetTrades } from "../../../../../test/fixtures/social/forget-trades.ts";
import type { TradeKit } from "../../trade/trade-kit.ts";
import type { Portfolio } from "./use-portfolio.tsx";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { toast } = await import("sonner");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ownTradeOf, ownTrades } = await import("#web/components/blast-feel/trade-show.ts");
const { FeedOverlaysProvider } = await import("../../feed-ui/shell-bridge.tsx");
const { ShellPortfolioProvider } = await import("../../shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("../../shell-portfolio-context-model.ts");
const { portfolioQuery } = await import("../../queries.ts");
const { createQuickBuys } = await import("../use-home-controller.ts");

const COIN = `0x${"a".repeat(64)}::cat::CAT`;
const WALLET = `0x${"b".repeat(64)}`;
const wallet = {
  coins: [{ coin_type: COIN, symbol: "CAT", name: "Cat", decimals: 9, icon_url: null, balance: "5000000000", presale_id: null, value_usd: null, basis_usd: null, pnl_usd: null }],
  balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } }, commitments: null, positions: [], unavailable: [],
  wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 }, prices_as_of_ms: 1,
} as unknown as SocialPortfolio;

// The signed-in wallet comes from the sign-in provider, which a test does not have.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "../use-trading-portfolio" || !context.parentURL?.endsWith("/use-portfolio.tsx")) return next(specifier, context);
    const stub = `const held = { accountId: "me", address: ${JSON.stringify(WALLET)}, portfolio: ${JSON.stringify(wallet)}, shellState: null, summaryUpdatedAt: 0, refresh() {}, retryHoldings() {} };
      export const useHomeWalletPortfolio = () => held;
      export const homeWallet = (address) => ({ address, label: "me" });`;
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stub)}` };
  },
});
const { usePortfolio } = await import("./use-portfolio.tsx");
hooks.deregister();

/** The shell's trades, whose answers never come. */
const tradeKit = { signedIn: true, batch: () => new Promise(() => {}) } as unknown as TradeKit;

test("a Sell button kept from an earlier update sells the way the page would sell now", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  client.setQueryData(portfolioQuery(async () => null, undefined, false, WALLET).queryKey, wallet);
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => { root.unmount(); forgetTrades(); });
    client.clear();
  });
  const quickBuys = createQuickBuys();
  let portfolio!: Portfolio;
  function Home({ pay }: Readonly<{ pay: "sui" | "usdc" }>) {
    const now = usePortfolio({ quick: { pay, amount: "1", slippageBps: 100 }, quickBuys, tap: () => {}, board: null, balances: null, trading: true, rowTrades: true });
    useLayoutEffect(() => { portfolio = now; });
    return null;
  }
  const show = (pay: "sui" | "usdc") => act(async () => root.render(withQueryClient(client, <FeedOverlaysProvider value={{ tradeKit, trading: true }}><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Home pay={pay} /></ShellPortfolioProvider></FeedOverlaysProvider>)));
  await show("sui");
  const kept = portfolio.quickSell(COIN);
  assert.deepEqual([kept.held, kept.disabledReason, kept.out], [true, undefined, "SUI"]);
  await show("usdc");
  await act(async () => kept.onSell(50));
  assert.equal(ownTradeOf(ownTrades.getState(), WALLET, COIN)?.into, "USDC");
  await act(async () => kept.onSell(50));
  assert.ok(toast.getToasts().some((each) => "title" in each && each.id === "already-trading"), "a second press says why it sells nothing");
});
