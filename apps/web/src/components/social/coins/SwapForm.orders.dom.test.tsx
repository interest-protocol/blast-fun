import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { LaunchpadSignerProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { publishMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { typedAmount } = await import("#web/components/social/trade/trade-ticket.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { SwapForm } = await import("./SwapForm");

const usd = FIXTURE_COINS[0]!;
const coin = FIXTURE_COINS[2]!;

/** The signed-in order action's text inside the sheet's dock, and anywhere on the ticket. */
async function orderAction(t: test.TestContext, phone: boolean, tab: "Limit" | "DCA", side: "buy" | "sell") {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: phone && query.includes("760px") }));
  publishMarket(coin.coinType, { observed: 1, cap: 1_600_000, quotePerToken: 0.002, quoteUsd: 1, quote: usd });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  const [inCoin, outCoin] = side === "buy" ? [usd, coin] : [coin, usd];
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn><LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>
    <SwapForm active persistent focus={coin.key} inCoin={inCoin} outCoin={outCoin} field={typedAmount("", inCoin.decimals)} onField={() => undefined}
      detail={false} onDetail={() => undefined} onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
      trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [],
        requestQuote: async (body) => ({ status: "ok", body: fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()), httpStatus: 200 }),
        trade: async () => assert.fail("choosing an order type must never trade") }} />
  </LaunchpadSignerProvider></SocialViewerProvider>)));
  const choice = [...container.querySelectorAll<HTMLElement>('[role="tab"], button')].find((button) => button.textContent === tab);
  assert.ok(choice, `${tab} is offered`);
  await act(async () => choice.click());
  const text = (selector: string) => container.querySelector(`[data-order-mode] ${selector}`)?.textContent ?? null;
  const found = { docked: text(".dock > * [data-trade]"), shown: text("[data-trade]") };
  await act(async () => root.unmount());
  publishMarket(coin.coinType, null);
  client.clear();
  container.remove();
  return found;
}

// On a pooled coin the order button scrolled away while Market's stayed on the sheet's edge.
for (const tab of ["Limit", "DCA"] as const) for (const side of ["buy", "sell"] as const) {
  test(`${tab} ${side} docks its action on a phone, as Market does; desktop never docks`, async (t) => {
    const phone = await orderAction(t, true, tab, side);
    assert.match(phone.shown ?? "", tab === "Limit" ? new RegExp(`Place limit ${side}`) : /Start DCA/);
    assert.equal(phone.docked, phone.shown);
    const desktop = await orderAction(t, false, tab, side);
    assert.equal(desktop.shown, phone.shown);
    assert.equal(desktop.docked, null);
  });
}
