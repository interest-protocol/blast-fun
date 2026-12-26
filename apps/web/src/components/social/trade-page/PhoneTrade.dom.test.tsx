import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { installTestDom, recordAnimations, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { SHELL_PHONE_QUERY } from "#web/components/blast-ui/nav.ts";
import type { TradeType } from "./trade-page-model.ts";

const KESTREL = FIXTURE_COINS[2]!;

const { document, window } = installTestDom("http://127.0.0.1/trade");
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { PhoneTrade } = await import("./PhoneTrade.tsx");
const { suiCoin, usdcCoin } = await import("../app-home/swap/swap-dialog-model.ts");
const { coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { openSide, openTradePage, pickType } = await import("./trade-page-model.ts");

const ignore = () => undefined;

/** A wallet that is read, with nothing in it. */
const EMPTY = { state: { status: "ready", summary: { wallet: { sui: { units: 0, usd: "0.00" }, usdc: { units: 0, usd: "0.00" } } } }, positions: "ready", coins: [], hidden: false } as never;

async function mount(t: TestContext, { guest = false, type = "limit" as TradeType, portfolio = { state: { status: "loading" }, positions: "pending", coins: null, hidden: false } as never } = {}) {
  const match = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => query === SHELL_PHONE_QUERY ? { ...match(query), matches: true } : match(query));
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const motion = recordAnimations();
  let hold: (held: boolean) => void = ignore;
  function Phone() {
    const [state, setState] = useState(() => openTradePage({ type, coin: KESTREL.coinType }));
    const [held, setHeld] = useState(false);
    hold = setHeld;
    return <PhoneTrade nowMs={0} balances={null} closed={false} coin={state.coin === null ? null : [KESTREL, suiCoin(), usdcCoin()].find((coin) => coinKey(coin.coinType) === coinKey(state.coin)) ?? null} guest={guest} held={held} holdings={[KESTREL]} onForm={ignore} onHeld={ignore} onOpen={(coin, side) => setState((now) => openSide(now, coin, side))} onSide={ignore}
      onType={(type) => setState((now) => pickType(now, type))} orders={{ dca: [], limit: null }} price={null} ordersOf={(type, showing) => <p data-list={type}>{showing}</p>}
      portfolio={portfolio} retry={null} state={state} switching={false} view={null} />;
  }
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, (
    <AppRouterContext value={{} as never}><SocialViewerProvider signedIn={!guest} getAccessToken={async () => null}><Phone /></SocialViewerProvider></AppRouterContext>
  ))));
  const row = () => container.querySelector<HTMLElement>("[data-second-bar]")!;
  return {
    row,
    list: (type: string) => container.querySelector(`[data-list="${type}"]`),
    window: () => document.querySelector('[role="dialog"]'),
    hold: (held: boolean) => act(async () => hold(held)),
    press: async (target: Element | undefined | null) => {
      assert.ok(target, "something to press");
      await act(async () => (target as HTMLElement).click());
      await act(async () => motion.finishAll());
    },
    cash: (name: string) => [...container.querySelectorAll('section[aria-labelledby="trade-cash"] button')].find((row) => row.textContent!.includes(name)),
    tab: (name: string) => [...container.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === name),
  };
}

test("one row over the menu holds the list's switch and the main button, and each type keeps its own list", async (t) => {
  const page = await mount(t);
  assert.match(page.row().textContent!, /Open.*Past.*New limit/);
  await page.press([...page.row().querySelectorAll('[role="radio"]')].at(-1));
  assert.deepEqual([page.list("limit")!.textContent, page.list("dca")!.textContent], ["past", "open"]);
  await page.press(page.tab("DCA"));
  assert.match(page.row().textContent!, /New DCA/);
  assert.equal(page.list("limit")!.closest('[role="tabpanel"]')!.hasAttribute("inert"), true, "a list out of sight takes no press");
  await page.press(page.tab("Swap"));
  assert.match(page.row().textContent!, /Portfolio.*Following.*Swap/);
});

test("a new limit comes up in a window that says why it cannot be placed, and stays while the wallet has the press", async (t) => {
  const page = await mount(t);
  await page.press(page.row().querySelector("button:not([role])"));
  const open = await waitFor(page.window, "the window");
  assert.match(open.textContent!, /Limit order.*KSTL.*No Limit for KSTL/);
  await page.hold(true);
  await page.press(open.querySelector('[aria-label="Close"]'));
  assert.equal(open.getAttribute("aria-hidden"), null, "an order on its way stays in sight");
  await page.hold(false);
  await page.press(open.querySelector('[aria-label="Close"]'));
  await waitFor(() => !page.window() || page.window()!.getAttribute("aria-hidden") === "true", "the window closes");
});

test("a guest's main button signs in", async (t) => {
  const page = await mount(t, { guest: true });
  assert.equal(page.row().textContent, "Sign in");
});

test("a cash row with nothing in it still opens the swap form, on Buy", async (t) => {
  const page = await mount(t, { type: "swap", portfolio: EMPTY });
  await page.press(page.cash("USDC"));
  const open = await waitFor(page.window, "the swap window", 5_000);
  await waitFor(() => /SUI[^]*USDC/.test(open.textContent!), "a buy of USDC with SUI", 5_000);
});
