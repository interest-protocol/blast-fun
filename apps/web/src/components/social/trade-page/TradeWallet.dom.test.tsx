import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ComponentProps } from "react";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom("http://127.0.0.1/trade");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { showWallet, useWalletSheetOpen } = await import("../app-home/wallet/wallet-store.ts");
const { MoneyLine, WalletCoins } = await import("./TradeWallet.tsx");

const WALLET = "0x" + "a".repeat(64);
const KSTL = PROFILE_PNL.assets[0]!;
/** Three cents down on what is left. */
const HELD = {
  coin_type: KSTL.coin_type, symbol: "KSTL", balance: "1000000", decimals: 6, value_usd: "5.00", basis_usd: "5.03", basis_complete: true, pnl_usd: "-0.03", pnl_multiple: 0.994,
} as unknown as PortfolioCoin;
/** Another 28 cents lost on what was sold. */
const RECORD = { ...PROFILE_PNL, wallet: WALLET, assets: [{ ...KSTL, basis_usd: "5.03", realized_usd: "-0.28", unrealized_usd: "-0.03", total_usd: "-0.31" }] };

type Props = ComponentProps<typeof WalletCoins>;

async function mount(t: TestContext, { shown = true, hidden = false, answer = async () => Response.json(RECORD) }: { shown?: boolean; hidden?: boolean; answer?: () => Promise<Response> } = {}) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("/me/pnl")) return Response.json({}, { status: 503 });
    asked.push(url);
    return answer();
  });
  const portfolio = { address: WALLET, state: { status: "loading" }, positions: "ready", coins: [HELD], hidden, retryHoldings: () => undefined } as unknown as Props["portfolio"];
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const show = (shown: boolean) => act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={async () => "token"}>
    <WalletCoins guest={false} onPick={() => undefined} picked={null} portfolio={portfolio} shown={shown} switching={false} />
  </SocialViewerProvider>)));
  await show(shown);
  return { asked, show, text: () => container.textContent! };
}

test("a coin's row says what it made in all, sold and held, as the profile does", async (t) => {
  const { asked, text } = await mount(t);
  await waitFor(() => text().includes("0.31"), "the whole result");
  assert.doesNotMatch(text(), /0\.03/, "not only what is left");
  assert.equal(asked.length, 1);
  assert.ok(asked[0]!.includes("wallet=" + WALLET), "of the wallet in the header");
});

test("the record is asked for once the list is on screen, and no part passes for the whole until it is in", async (t) => {
  let send: (response: Response) => void = () => undefined;
  const { asked, show, text } = await mount(t, { shown: false, answer: () => new Promise((resolve) => { send = resolve; }) });
  assert.deepEqual(asked, []);
  assert.doesNotMatch(text(), /0\.03/);
  await show(true);
  await waitFor(() => asked.length === 1, "one request");
  assert.match(text(), /KSTL/, "the coin stands while its result is read");
  assert.doesNotMatch(text(), /0\.03/);
  await show(false);
  await act(async () => send(Response.json(RECORD)));
  await waitFor(() => text().includes("0.31"), "the result, kept when the list is swiped away");
  assert.equal(asked.length, 1);
});

test("a record that fails says so under the coins, and hidden amounts ask for none", async (t) => {
  const failed = await mount(t, { answer: async () => Response.json({ error: { code: "bad_request" } }, { status: 400 }) });
  await waitFor(() => /PnL couldn’t load/.test(failed.text()), "the reason");
  assert.match(failed.text(), /KSTL/);
  assert.doesNotMatch(failed.text(), /0\.03/);
  t.mock.restoreAll();
  const hidden = await mount(t, { hidden: true });
  assert.deepEqual(hidden.asked, []);
  assert.doesNotMatch(hidden.text(), /0\.03|0\.31/);
});

test("Withdraw opens the one wallet", async (t) => {
  const Open = () => <output>{String(useWalletSheetOpen())}</output>;
  const portfolio = { state: { status: "loading" }, hidden: false } as unknown as Props["portfolio"];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => { showWallet(null); root.unmount(); });
    container.remove();
  });
  await act(async () => root.render(<><MoneyLine orders={undefined} portfolio={portfolio} switching={false} /><Open /></>));
  assert.equal(container.querySelector("output")!.textContent, "false");
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Withdraw")!.click());
  assert.equal(container.querySelector("output")!.textContent, "true");
});
