import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";
import type { UseSocialAccount } from "../use-social-account";
import type { RowBuy } from "./phone-home-model";
import type { QuickBuyTap } from "./use-quick-buy";

/*
 * Leaving Home says "Nothing was sent" for a curve buy that still waits, before its turn comes. What keeps that true
 * is far from the words: the page's signer goes with it, and the trade looks again when its turn comes. So the real
 * buy runs here, on a pretend node and with a wallet that only counts what it is asked to sign.
 */
const fakes = { chain: createTradeFixtureChain(), asked: 0 };
(globalThis as unknown as { __blastLeftBuy: typeof fakes }).__blastLeftBuy = fakes;
const source = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const chainUrl = source("export const useLaunchpadChain = (config) => ({ client: globalThis.__blastLeftBuy.chain.client, manifest: config.manifest, mode: 'non-production' });");
const walletUrl = source(`
  export const socialDAppKit = () => ({ signTransaction: async () => {
    globalThis.__blastLeftBuy.asked += 1;
    throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  } });
  export const suiSigningAccount = async () => ({});
`);
registerHooks({ resolve(specifier, context, next) {
  if (specifier.endsWith("/trade/use-launchpad-chain.ts")) return { shortCircuit: true, url: chainUrl };
  if (specifier.endsWith("/sign-in/sui-wallet-signer.ts")) return { shortCircuit: true, url: walletUrl };
  return next(specifier, context);
} });

// The line for trades is the browser's own locks, which the pretend page does not have.
const { locks } = navigator;
const { document } = installTestDom();
Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { ownTrades } = await import("#web/components/blast-feel/trade-show.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { CurveTradeSetupContext } = await import("#web/components/launchpad/trade/curve-trade-context.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { WalletSessionProvider } = await import("../WalletSession.tsx");
const { SocialAccountContext } = await import("../use-social-account");
const { inTurn } = await import("../trade/trade-turns.ts");
const { createQuickBuys } = await import("./use-home-controller");
const { useQuickBuy } = await import("./use-quick-buy.tsx");

const WALLET = fixtureWalletSigner().address;
const ACCOUNT = { status: "ready", account: { account_id: "account", wallets: [{ address: WALLET, kind: "external" }] }, refresh: () => {} } as unknown as UseSocialAccount;
const SETUP: CurveTradeSetup = {
  availability: { status: "available", config: { network: "mainnet", baseUrl: "https://node.invalid", manifest: NON_PRODUCTION_MANIFEST, mode: "production" } },
  connection: { privyAppId: null, nonce: "" },
};
const buy = {
  route: "curve", curveQuoteType: SUI_COIN_TYPE, pay: "sui", amount: "2", pill: { amount: "2", coin: "SUI", enough: true, held: 100, signs: true },
  action: { side: "buy", slippageBps: 100, coin: { coin_type: TRADE_MEME_TYPE, launch_id: TRADE_LAUNCH_ID, symbol: "TOAD", decimals: 9, icon_url: null } },
} as unknown as RowBuy;
const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");
const waits = () => [...ownTrades.getState().values()].some((trade) => trade.waiting);

/** Home, with one buy of TOAD waiting behind an earlier trade of the same wallet. */
async function buyInLine(t: import("node:test").TestContext) {
  t.mock.method(globalThis, "fetch", async (url: string) => String(url).startsWith("/api/social/me/wallet")
    ? Response.json({ address: WALLET, signer: "wallet", fee: "wallet", coins: null, as_of_ms: 123 })
    : new Response("{}", { status: 503 }));
  fakes.asked = 0;
  let tap!: QuickBuyTap;
  let walletRead = false;
  const store = createQuickBuys();
  function Home() {
    const quick = useQuickBuy(store, "page");
    useLayoutEffect(() => {
      tap = quick.tap;
      walletRead = quick.waitText === null;
    });
    return quick.runner;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  const page = (home: boolean) => act(async () => root.render(
    <AppRouterContext value={{ push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never}>
      <QueryProvider client={client}><WalletSessionProvider initialSelection="wallet"><SocialViewerProvider signedIn sessionIdentity="wallet" getAccessToken={async () => null}>
        <SocialAccountContext value={ACCOUNT}><CurveTradeSetupContext value={SETUP}><ToastProvider>{home && <Home />}</ToastProvider></CurveTradeSetupContext></SocialAccountContext>
      </SocialViewerProvider></WalletSessionProvider></QueryProvider>
    </AppRouterContext>,
  ));
  await page(true);
  // A press before that buys nothing.
  await act(async () => { await waitFor(() => walletRead, "the wallet is read", 5_000); });
  const earlier = Promise.withResolvers<void>();
  const before = inTurn(WALLET, null, () => earlier.promise);
  await act(async () => tap(buy, { key: "toad", href: "/coin/toad", symbol: "TOAD", walletAddress: WALLET }));
  await act(async () => { await waitFor(waits, "the buy waits", 5_000); });
  /** Its turn comes, and is over: a trade behind it in the same line runs last. */
  const turn = () => act(async () => {
    earlier.resolve();
    await before;
    await inTurn(WALLET, null, async () => undefined);
  });
  return { leave: () => page(false), turn };
}

test("a curve buy that waited asks the wallet when its turn comes", async (t) => {
  const { turn } = await buyInLine(t);
  assert.equal(fakes.asked, 0);
  await turn();
  assert.equal(fakes.asked, 1);
});

test("a curve buy whose page was left while it waited is never sent, as the page said", async (t) => {
  const { leave, turn } = await buyInLine(t);
  await leave();
  await waitFor(() => words().includes("TOAD not bought. You left the page before its turn. Nothing was sent."), "the words, before its turn");
  await turn();
  assert.deepEqual([fakes.asked, fakes.chain.calls.execute], [0, 0]);
});
