import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom("http://127.0.0.1/portfolio");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate.tsx");
const { MoneyLine, useBoardPositions } = await import("./TradeWallet.tsx");
const { Gain } = await import("./board-rows.tsx");

const WALLET = "0x" + "a".repeat(64);
const KSTL = PROFILE_PNL.assets[0]!;
/** Three cents down on what is left. */
const HELD = {
  coin_type: KSTL.coin_type, symbol: "KSTL", balance: "1000000", decimals: 6, value_usd: "5.00", basis_usd: "5.03", basis_complete: true, pnl_usd: "-0.03", pnl_multiple: 0.994,
} as unknown as PortfolioCoin;
/** Another 28 cents lost on what was sold. */
const RECORD = { ...PROFILE_PNL, wallet: WALLET, assets: [{ ...KSTL, basis_usd: "5.03", realized_usd: "-0.28", unrealized_usd: "-0.03", total_usd: "-0.31" }] };

type Props = Parameters<typeof useBoardPositions>[0];

/** Every held coin as the board tells it. */
function Coins(props: Props) {
  const { positions, notice } = useBoardPositions(props);
  return <>{[...positions.values()].map((row) => <p key={row.key}>{row.symbol} {row.value} <Gain amount position={row} /></p>)}{notice}</>;
}

async function mount(t: TestContext, { hidden = false, coin = HELD, answer = async () => Response.json(RECORD) }: { hidden?: boolean; coin?: PortfolioCoin; answer?: () => Promise<Response> } = {}) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("/me/pnl")) return Response.json({}, { status: 503 });
    asked.push(url);
    return answer();
  });
  const portfolio = { address: WALLET, state: { status: "loading" }, positions: "ready", coins: [coin], hidden, retryHoldings: () => undefined } as unknown as Props["portfolio"];
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={async () => "token"}><Coins portfolio={portfolio} switching={false} /></SocialViewerProvider>)));
  return { asked, text: () => container.textContent! };
}

test("a coin's row says what it made in all, sold and held, as the profile does", async (t) => {
  const { asked, text } = await mount(t);
  await waitFor(() => text().includes("0.31"), "the whole result");
  assert.doesNotMatch(text(), /0\.03/, "not only what is left");
  assert.equal(asked.length, 1);
  assert.ok(asked[0]!.includes("wallet=" + WALLET), "of the wallet in the header");
});

test("a price that moved since the record was read moves the result with the worth", async (t) => {
  const { text } = await mount(t, { coin: { ...HELD, value_usd: "9.00", pnl_usd: "3.97" } });
  await waitFor(() => text().includes("3.69"), "3.97 up on what is left, 0.28 lost before");
  assert.doesNotMatch(text(), /0\.31/);
});

test("a result is worked out in whole cents, as the profile does", async (t) => {
  const { asked, text } = await mount(t, { coin: { ...HELD, value_usd: "5.01", value_usd_exact: "5.005" } as PortfolioCoin });
  await waitFor(() => asked.length === 1 && text().includes("0.30"), "5.01 less 5.03, and 0.28 lost before");
});

test("a coin sold and bought again keeps the result as it was read, not one from the earlier cost", async (t) => {
  const { asked, text } = await mount(t, { coin: { ...HELD, value_usd: "9.00", basis_usd: "8.90", pnl_usd: "0.10" } });
  await waitFor(() => asked.length === 1 && text().includes("0.31"), "the record's own result");
  assert.doesNotMatch(text(), /3\.69/, "9.00 now less the 5.03 that was paid before");
});

test("a coin that lost its price shows no result of an older one", async (t) => {
  const { asked, text } = await mount(t, { coin: { ...HELD, value_usd: null, value_usd_exact: undefined, pnl_usd: null } as PortfolioCoin });
  await waitFor(() => asked.length === 1 && text().includes("PnL incomplete"), `no result, not ${text()}`);
  assert.doesNotMatch(text(), /0\.31/);
});

test("no part passes for the whole until the record is in", async (t) => {
  let send: (response: Response) => void = () => undefined;
  const { asked, text } = await mount(t, { answer: () => new Promise((resolve) => { send = resolve; }) });
  await waitFor(() => asked.length === 1, "one request");
  assert.match(text(), /KSTL/, "the coin stands while its result is read");
  assert.doesNotMatch(text(), /0\.03/);
  await act(async () => send(Response.json(RECORD)));
  await waitFor(() => text().includes("0.31"), "the result");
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

test("Deposit and Withdraw ask the page for their own part of the wallet", async (t) => {
  const board = { inOrders: null, limitsLocked: false, ordersFailed: false } as unknown as Parameters<typeof MoneyLine>[0]["board"];
  const portfolio = { state: { status: "loading" }, hidden: false } as unknown as Props["portfolio"];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const asked: string[] = [];
  await act(async () => root.render(<MoneyLine alerts={[]} board={board} onPick={() => undefined} onWallet={(tab) => asked.push(tab)} portfolio={portfolio} switching={false} />));
  for (const name of ["Withdraw", "Deposit"]) await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === name)!.click());
  assert.deepEqual(asked, ["withdraw", "deposit"]);
});

/** The money at the top of the page as words, for a wallet of $100 in coins. */
async function moneyOf(t: TestContext, orders: Partial<Parameters<typeof MoneyLine>[0]["board"]>, summary: Record<string, unknown> = {}) {
  const board = { inOrders: null, limitsLocked: false, ordersPending: false, ordersFailed: false, ...orders } as unknown as Parameters<typeof MoneyLine>[0]["board"];
  const wallet = { sui: { atoms: "0" }, usdc: { atoms: "0" } };
  const ready = { total_usd: 100, today: { usd: 10, pct: 11 }, breakdown: { coins: 100, committed: 0, claimable: 0 }, wallet, ...summary };
  const portfolio = { state: { status: "ready", summary: ready }, hidden: false } as unknown as Props["portfolio"];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<MoneyLine alerts={[]} board={board} onPick={() => undefined} onWallet={() => undefined} portfolio={portfolio} switching={false} />));
  return container.textContent!;
}

test("the total says when it leaves orders out, and never counts an old list of them", async (t) => {
  const inOrders = { usd: 40, more: false, old: false };
  assert.match(await moneyOf(t, { inOrders }), /^\$140\+\$9 today.*In orders\$40(?!\+)/);
  assert.match(await moneyOf(t, { ordersPending: true }), /^\$100\+\+\$9 today/, "orders are on their way");
  const failed = await moneyOf(t, { inOrders, ordersFailed: true });
  assert.match(failed, /^\$100\+\+\$9 today/, "an order that ended since is in the wallet already");
  assert.doesNotMatch(failed, /In orders/);
});

test("orders without a price are unpriced, not $0", async (t) => {
  const text = await moneyOf(t, { inOrders: { usd: null, more: true, old: false } });
  assert.match(text, /^\$100\+\+\$9 today/);
  assert.match(text, /In ordersUnpriced/);
});

test("a total that counts an order at an old price says so", async (t) => {
  assert.match(await moneyOf(t, { inOrders: { usd: 40, more: false, old: true } }), /^\$140Not up to date/);
});

test("figures of an older read say so, and tell no move of today", async (t) => {
  const text = await moneyOf(t, {}, { outdated: true });
  assert.match(text, /^\$100Not up to date/);
  assert.doesNotMatch(text, /today/);
});
