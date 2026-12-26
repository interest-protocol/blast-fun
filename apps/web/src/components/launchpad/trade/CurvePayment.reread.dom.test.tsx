import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialTradeQuote, SocialTradeQuoteRequest } from "@blast/core/web/contracts/trades.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { fixtureRoutedQuote, fixtureWallet } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import type { CurvePayment } from "./CurvePayment";

const ADDRESS = "0x" + "1".repeat(64);
const walletUrl = `data:text/javascript,${encodeURIComponent(`export const useCoinTradeWallet = () => ({ signedIn: true, pending: false, identity: 'wallet-1', address: '${ADDRESS}', network: 'mainnet', problem: null, retry() {} });`)}`;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./CoinTradeSignerProvider" && /\/trade\/CurvePayment\.tsx$/.test(context.parentURL ?? "")) return { shortCircuit: true, url: walletUrl };
  return next(specifier, context);
} });

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { useCurvePayment } = await import("./CurvePayment");

/** Buy on a SUI curve, opened from Home with USDC to pay with. */
async function payWithUsdc(t: TestContext, wallet: () => Response) {
  const reads = { usdc: 1_000_000n, balance: 0, quotes: 0, change: {} as Partial<SocialTradeQuote> };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "https://blast.fun");
    if (url.pathname.endsWith("/trades/quote")) {
      reads.quotes += 1;
      const quote = fixtureRoutedQuote(JSON.parse(String(init?.body)) as SocialTradeQuoteRequest, { num: 400n, den: 1n }, { nowMs: Date.now() });
      return Response.json({ ...quote, ...reads.change });
    }
    const coin = url.searchParams.get("balance_coin");
    if (coin === null) return wallet();
    reads.balance += 1;
    return Response.json({ address: ADDRESS, coin_type: coin, atoms: String(reads.usdc), as_of_ms: 1 });
  });
  const input = { launchId: "0xlaunch", direction: "buy", amount: "5", slippageBps: 100n } as const;
  const session = { launchId: "0xlaunch", direction: "buy", balances: { quote: 9_000_000_000n, meme: 0n }, controllers: { buy: { getState: () => ({ phase: "editing", input }), edit() {} } } };
  const curve = { symbol: "TOAD", quote: { coinType: SUI_COIN_TYPE, symbol: "SUI", decimals: 9, iconUrl: null } };
  let payment!: CurvePayment;
  function Subject({ phase, control }: { phase: string; control: boolean }) {
    payment = useCurvePayment(session as never, curve as never, { input, phase }, true, { payKey: "usdc", seq: 1 });
    return control && payment.control;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const client = createTestQueryClient({ queries: { retry: false } });
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const show = (phase: string, control = false) => act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn getAccessToken={async () => "token"}><Subject phase={phase} control={control} /></SocialViewerProvider>)));
  await show("editing");
  await act(async () => settleQueries(client));
  return { reads, show, payment: () => payment, press: (run: () => void) => act(async () => { run(); await settleQueries(client); }) };
}

test("a coin that pays by route is read again, with its price", async (t) => {
  const { reads, payment, press } = await payWithUsdc(t, () => Response.json({ ...fixtureWallet("sponsored", { usdc: 1_000_000n, kstl: 0n, lumn: 0n }), address: ADDRESS }));
  await waitFor(() => payment().block, "the shortage");
  assert.equal(payment().block!.reason, "Not enough USDC");
  await waitFor(() => reads.quotes > 0, "the first price");
  const before = { ...reads };
  reads.usdc = 9_000_000n;
  await press(payment().reread!);
  await waitFor(() => payment().ready, "the payment once the wallet was topped up");
  assert.equal(payment().block, null);
  assert.ok(reads.balance > before.balance && reads.quotes > before.quotes, "both were asked again");
});

test("a coin that pays by route pays only with the price for what was typed", async (t) => {
  const { reads, payment, press } = await payWithUsdc(t, () => Response.json({ ...fixtureWallet("sponsored", { usdc: 9_000_000n, kstl: 0n, lumn: 0n }), address: ADDRESS }));
  reads.usdc = 9_000_000n;
  reads.change = { amount_in: "4000000" };
  await press(payment().reread!);
  await waitFor(() => payment().block?.reason === "Price didn’t load. Try again", "a price for 4 USDC, when 5 was typed");
  assert.equal(payment().ready, false);
  assert.equal(payment().payment, undefined, "nothing to send");
  reads.change = {};
  await press(payment().block!.fix!);
  await waitFor(() => payment().ready, "the price for 5 USDC");
  assert.ok(payment().payment?.quoteId);
});

/** On 2026-12-25 these rows came and went with every new price and moved the form under the trader's finger. */
test("what a payment by route does keeps its rows under Details while the price is not there", async (t) => {
  const { reads, payment, press } = await payWithUsdc(t, () => Response.json({ ...fixtureWallet("sponsored", { usdc: 9_000_000n, kstl: 0n, lumn: 0n }), address: ADDRESS }));
  const rows = (fee: string | null) => [
    { label: "Payment", value: "USDC → SUI → TOAD" },
    { label: "Swap and buy", value: "Complete together" },
    { label: "Routing fee", value: fee },
    { label: "Extra SUI", value: "Comes back" },
  ];
  reads.usdc = 9_000_000n;
  reads.change = { amount_in: "4000000" };
  await press(payment().reread!);
  await waitFor(() => payment().block?.fix, "a price for 4 USDC, when 5 was typed");
  assert.deepEqual(payment().details, rows(null));
  reads.change = { blast_fee_amount: "20000000" };
  await press(payment().block!.fix!);
  await waitFor(() => payment().ready, "the price for 5 USDC");
  assert.deepEqual(payment().details, rows("0.02 SUI"));
  reads.change = { blast_fee_amount: "0" };
  await press(payment().reread!);
  await waitFor(() => payment().details[2]!.value !== "0.02 SUI", "a price without a fee");
  assert.deepEqual(payment().details, rows("0 SUI"));
});

test("a wallet that couldn’t load keeps its code and reference above the button that reads it again", async (t) => {
  let asked = 0;
  const { payment, press } = await payWithUsdc(t, () => {
    asked += 1;
    return Response.json({ error: { code: "service_unavailable", message: "Down" } }, { status: 503, headers: { "x-request-id": "req-42" } });
  });
  await waitFor(() => payment().notice, "the failure");
  assert.match(payment().notice!, /Code: service_unavailable\. Reference: req-42\./);
  assert.equal(payment().block!.reason, "Your coins didn’t load. Try again");
  const before = asked;
  await press(payment().block!.fix!);
  assert.ok(asked > before, "the press asks for the wallet again");
});

test("a coin picker left open closes for good once the wallet is asked, or when it leaves the panel", async (t) => {
  const { press, show } = await payWithUsdc(t, () => Response.json({ ...fixtureWallet("sponsored", { usdc: 9_000_000n, kstl: 0n, lumn: 0n }), address: ADDRESS }));
  const picker = () => document.querySelector<HTMLButtonElement>('[aria-label="Pay with USDC"]')!;
  const state = () => [picker().getAttribute("aria-expanded"), picker().disabled];
  const open = async () => {
    await show("editing", true);
    await press(() => picker().click());
    assert.deepEqual(state(), ["true", false]);
  };
  await open();
  await show("signing", true);
  assert.deepEqual(state(), ["false", true]);
  await show("editing", true);
  assert.deepEqual(state(), ["false", false]);
  await open();
  await show("editing", false);
  await show("editing", true);
  assert.deepEqual(state(), ["false", false]);
});
