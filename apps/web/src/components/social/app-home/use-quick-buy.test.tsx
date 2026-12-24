import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { TradeKit } from "../trade/trade-kit";
import type { UseSocialAccount } from "../use-social-account";
import type { RowBuy } from "./phone-home-model";
import type { QuickBuyTap } from "./use-quick-buy";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { FeedOverlaysProvider } = await import("../feed-ui/shell-bridge");
const { SocialViewerProvider } = await import("../SignInGate");
const { SocialAccountContext } = await import("../use-social-account");
const { createQuickBuys } = await import("./use-home-controller");
const { useQuickBuy } = await import("./use-quick-buy.tsx");

const NOVA = "0xc01::nova::NOVA";
const buy = {
  route: "swap", pay: "sui", amount: "2", pill: { amount: "2", coin: "SUI", enough: true },
  action: { side: "buy", slippageBps: 100, coin: { coin_type: NOVA, symbol: "NOVA", decimals: 9, icon_url: null } },
} as unknown as RowBuy;
const ACCOUNT = { status: "ready", account: { account_id: "account", wallets: [{ address: "0xa11ce", kind: "embedded" }] }, refresh: () => {} } as unknown as UseSocialAccount;
const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");

test("from the press to its result a buy always shows a sign: Buying at once, and a busy button until the result is on the page", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  let answer: (failed: Error) => void = () => {};
  let quotes = 0;
  const kit = {
    signedIn: true, signIn: () => {}, wallet: async () => null, send: async () => { throw new Error("never sent"); },
    quote: () => { quotes += 1; return new Promise((_, reject) => { answer = reject; }); },
  } as unknown as TradeKit;
  const quickBuys = createQuickBuys();
  const busy = () => quickBuys.read().busy.has("nova");
  let tap: QuickBuyTap = () => {};
  function Board() {
    const quick = useQuickBuy(quickBuys);
    tap = quick.tap;
    return quick.runner;
  }
  const client = createTestQueryClient();
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
  });
  await act(async () => root.render(
    <AppRouterContext value={{ push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never}>
      {withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={async () => null}>
        <SocialAccountContext value={ACCOUNT}><FeedOverlaysProvider value={{ tradeKit: kit, trading: true }}><ToastProvider><Board /></ToastProvider></FeedOverlaysProvider></SocialAccountContext>
      </SocialViewerProvider>)}
    </AppRouterContext>,
  ));
  const press = () => tap(buy, { key: "nova", href: "/coin/nova", symbol: "NOVA", walletAddress: "0xa11ce" });

  press();
  assert.ok(busy(), "the button answers in the same tick, before any request");
  await waitFor(() => words().includes("Buying NOVA for 2 SUI"), "the Buying message");
  press();
  await waitFor(() => quotes === 1, "one buy");

  // What is on the page at the moment the button lets go.
  let atRelease: string | undefined;
  quickBuys.subscribe(() => { if (!busy()) atRelease ??= words(); });
  answer(new Error("offline"));
  await waitFor(() => !busy(), "the button lets go");
  assert.match(atRelease!, /Couldn’t check the buy/, "the result was already on the page");
  await waitFor(() => !words().includes("Buying"), "Buying is gone");
  assert.equal(quotes, 1, "the second press bought nothing");
});
