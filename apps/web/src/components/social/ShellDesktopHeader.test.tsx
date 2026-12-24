import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { DEFAULT_HOTKEYS } = await import("#web/components/blast-ui/blocks/home/desktop/hotkeys.ts");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { saveDesktopPrefs } = await import("./app-home/desktop/desktop-prefs.ts");
const { ShellPortfolioProvider } = await import("./shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("./shell-portfolio-context-model.ts");
const { SocialViewerProvider } = await import("./SignInGate");
const { SocialAccountContext } = await import("./use-social-account");

const WALLET = `0x${"b".repeat(64)}`;
const wallet = {
  coins: [], balances: { sui: { atoms: "0", usd: "0.00" }, usdc: { atoms: "0", usd: "0.00" } }, commitments: null, positions: [], unavailable: [],
  wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 }, prices_as_of_ms: 1,
} as unknown as SocialPortfolio;
const account = { account_id: "me", callsign: "kai", wallets: [{ kind: "external", address: WALLET }] };
const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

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
const { useShellMoney } = await import("./ShellDesktopHeader.tsx");
hooks.deregister();

/** The header's money as a coin page draws it, beside a field to type in. */
function CoinPage() {
  const { money, runners } = useShellMoney(true);
  return <>{money}{runners}<input aria-label="Amount" /></>;
}

/** On 24 December 2026 P opened the portfolio on Home alone, while S and / worked on every page. */
test("the trader's own Portfolio key opens the drawer outside Home, never while typing", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => { root.unmount(); saveDesktopPrefs({ keys: DEFAULT_HOTKEYS }); });
    container.remove();
    client.clear();
  });
  await act(async () => root.render(withQueryClient(client, (
    <AppRouterContext value={router}><SocialAccountContext value={{ status: "ready", account: account as never, refresh() {} }}>
      <SocialViewerProvider accountId="me" callsign="kai" signedIn><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><CoinPage /></ShellPortfolioProvider></SocialViewerProvider>
    </SocialAccountContext></AppRouterContext>
  ))));
  const press = (key: string, target: EventTarget = document.body) => act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  const drawers = () => document.querySelectorAll("#pf-sheet").length;
  await press("p", document.querySelector('[aria-label="Amount"]')!);
  await press("s");
  assert.equal(drawers(), 0);
  await act(async () => saveDesktopPrefs({ keys: { ...DEFAULT_HOTKEYS, actions: { ...DEFAULT_HOTKEYS.actions, portfolio: "J" } } }));
  await press("p");
  assert.equal(drawers(), 0, "a key the trader gave away opens nothing");
  await press("j");
  assert.equal(drawers(), 1);
});
