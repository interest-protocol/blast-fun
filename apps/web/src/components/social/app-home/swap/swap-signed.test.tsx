import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";

import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";
import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag } from "@mysten/sui/utils";

import type { SocialTradeCoin, SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE, tradeFixtureCurve } from "../../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../../test/fixtures/social/coins/swap-fixture.ts";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { TradeSendInput } from "../../trade/trade-kit.ts";
import type { SwapOpen } from "./swap-dialog-model.ts";

const signer = fixtureWalletSigner();
const node = { chain: null as unknown };
Object.assign(globalThis, { swapSignedTest: node, swapSignedWallet: { signedIn: true, pending: false, identity: "wallet-1", address: signer.address, network: "mainnet", problem: null, retry() {} } });
// The node and the wallet are the only things faked: the route, the quote, the review and the bytes are the site's.
const fakes: Readonly<Record<string, string>> = {
  "use-launchpad-chain": "export const useLaunchpadChain = () => globalThis.swapSignedTest.chain;",
  CoinTradeSignerProvider: "export const CoinTradeSignerProvider = ({ children }) => children; export const useCoinTradeWallet = () => globalThis.swapSignedWallet;",
};
registerHooks({ resolve(specifier, context, next) {
  const fake = fakes[/([^/]+?)(?:\.tsx?)?$/.exec(specifier)?.[1] ?? ""];
  return fake ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(fake)}` } : next(specifier, context);
} });

const { document } = installTestDom();
const motion = recordAnimations();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { LaunchpadSignerSourceProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { CurveTradeSetupContext } = await import("#web/components/launchpad/trade/curve-trade-context.ts");
const { FeedOverlaysProvider } = await import("../../feed-ui/shell-bridge.tsx");
const { SocialViewerProvider } = await import("../../SignInGate.tsx");
const { SwapHost } = await import("./SwapHost.tsx");

const [, sui, kestrel] = FIXTURE_COINS as [never, (typeof FIXTURE_COINS)[number], (typeof FIXTURE_COINS)[number]];
const tradeCoin = (coin: Readonly<{ coinType: string; symbol: string }>, launch_id?: string): SocialTradeCoin =>
  ({ coin_type: coin.coinType, symbol: coin.symbol, name: coin.symbol, decimals: 9, icon_url: null, usd_price: null, presale_id: null, ...(launch_id ? { launch_id } : {}) });
const toad = tradeCoin({ coinType: TRADE_MEME_TYPE, symbol: "TOAD" }, TRADE_LAUNCH_ID);
const config = { network: "mainnet" as const, mode: "production" as const, baseUrl: "http://127.0.0.1:1", manifest: BLAST_DEPLOYMENTS.mainnet! };

async function open(t: TestContext, request: SwapOpen, curves: boolean) {
  const signed: Uint8Array[] = [];
  const quotes: SocialTradeQuoteRequest[] = [];
  const sent: TradeSendInput[] = [];
  const chain = createTradeFixtureChain({ meme: { [signer.address]: 5_000_000_000_000n } });
  node.chain = { client: chain.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" };
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/trades/quote")) {
      const body = JSON.parse(String(init?.body)) as SocialTradeQuoteRequest;
      quotes.push(body);
      return Response.json(fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()));
    }
    if (path.includes("balance_coin")) return Response.json({ address: signer.address, coin_type: new URL(path, "https://blast.test").searchParams.get("balance_coin"), atoms: "412380000000", as_of_ms: Date.now() });
    if (path.includes("identity=1")) return Response.json({ address: signer.address, signer: "wallet", fee: "sponsored", coins: null, as_of_ms: 1 });
    return Response.json({}, { status: 503 });
  });
  const watched = { ...signer, signTransaction: async (bytes: Uint8Array) => {
    signed.push(bytes);
    return signer.signTransaction(bytes);
  } };
  const source = { kinds: ["wallet"] as const, current: () => watched, connect: async () => watched };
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
    <AppRouterContext value={{} as never}><SocialViewerProvider signedIn getAccessToken={async () => null}>
      <FeedOverlaysProvider value={{ tradeKit: { send: async (ask: TradeSendInput) => { sent.push(ask); return { status: "traded" }; } } as never }}>
        <CurveTradeSetupContext value={curves ? { availability: { status: "available", config }, connection: { privyAppId: null, nonce: "" } } : null}>
          <LaunchpadSignerSourceProvider source={source}><SwapHost request={{ ...request, id: 1 }} onClose={() => {}} /></LaunchpadSignerSourceProvider>
        </CurveTradeSetupContext>
      </FeedOverlaysProvider>
    </SocialViewerProvider></AppRouterContext>
  ))));
  await act(async () => motion.finishAll());
  const dialog = await waitFor(() => document.querySelector<HTMLElement>('[role="dialog"]'), "the Swap window", 5_000);
  const button = () => dialog.querySelector<HTMLButtonElement>("[data-trade]")!;
  const type = async (field: HTMLInputElement, text: string) => act(async () => { setInputValue(field, text); field.dispatchEvent(testEvent("input")); });
  return {
    signed, quotes, sent,
    /** Types `amount` and a slippage of 3%, waits for the button named `verb` and presses it. */
    trade: async (amount: string, verb: string) => {
      const field = await waitFor(() => { const input = dialog.querySelector<HTMLInputElement>('input[inputmode="decimal"]'); return input && !input.readOnly && input; }, "a form to type in", 5_000);
      await type(field, amount);
      await act(async () => dialog.querySelector<HTMLElement>('[aria-expanded="false"]')!.click());
      await act(async () => dialog.querySelector<HTMLElement>('[aria-label^="Edit max slippage"]')!.click());
      const slippage = dialog.querySelector<HTMLInputElement>('input[aria-label="Max slippage"]')!;
      await type(slippage, "3");
      await waitFor(() => button().textContent === verb && button().getAttribute("aria-disabled") !== "true", `${verb}, not ${button().textContent}`, 5_000);
      await act(async () => { button().focus(); button().click(); });
      await act(async () => settleQueries(client));
    },
  };
}

/** The curve trade in signed bytes: its call, its coins and every number it names. */
function curveCall(bytes: Uint8Array) {
  const { commands, inputs } = Transaction.from(bytes).getData();
  const call = commands.find((command) => command.MoveCall?.typeArguments.length === 2)!.MoveCall!;
  const numbers = inputs.flatMap((input) => input.Pure ? [fromBase64(input.Pure.bytes)] : []).filter((raw) => raw.length === 8).map((raw) => BigInt(bcs.u64().parse(raw)));
  return { call: call.function, coins: call.typeArguments.map((type) => normalizeStructTag(type)), numbers };
}

/** 97% of what the curve gives, rounded up: never a unit less than the trader accepts. */
const at3Percent = (out: bigint) => (out * 97n + 99n) / 100n;

test("a buy on a curve signs the typed SUI and the least of the coin the slippage allows", async (t) => {
  const { trade, signed, quotes, sent } = await open(t, { to: toad }, true);
  await trade("2.5", "Buy TOAD");
  await waitFor(() => signed.length, "a signature", 5_000);
  assert.deepEqual(curveCall(signed[0]!), { call: "buy", coins: [TRADE_MEME_TYPE, sui.coinType], numbers: [at3Percent(previewBuy(tradeFixtureCurve(), 2_500_000_000n).memeOutNet), 2_500_000_000n] });
  assert.deepEqual([signed.length, quotes.length, sent.length], [1, 0, 0], "one signature, and nothing asked of the aggregator");
});

test("a sale on a curve signs the typed coin and the least SUI the slippage allows", async (t) => {
  const { trade, signed, quotes, sent } = await open(t, { from: toad }, true);
  await trade("1200", "Sell TOAD");
  await waitFor(() => signed.length, "a signature", 5_000);
  assert.deepEqual(curveCall(signed[0]!), { call: "sell", coins: [TRADE_MEME_TYPE, sui.coinType], numbers: [at3Percent(previewSell(tradeFixtureCurve(), 1_200_000_000_000n, 200n).quoteOutNet), 1_200_000_000_000n] });
  assert.deepEqual([signed.length, quotes.length, sent.length], [1, 0, 0], "one signature, and nothing asked of the aggregator");
});

for (const [side, request, verb, inCoin, outCoin] of [
  ["buy", { to: tradeCoin(kestrel) }, "Buy KSTL", sui, kestrel],
  ["sell", { from: tradeCoin(kestrel) }, "Sell KSTL", kestrel, sui],
] as const) test(`a ${side} away from a curve asks for and sends the typed amount, pair and slippage`, async (t) => {
  const { trade, signed, quotes, sent } = await open(t, request, false);
  await trade("2.5", verb);
  await waitFor(() => sent.length, "a trade", 5_000);
  assert.deepEqual(quotes.at(-1), { in_coin: inCoin.coinType, out_coin: outCoin.coinType, side, amount_in: "2500000000", slippage_bps: 300 });
  assert.equal(sent[0]!.quote.quote_id, `q1.fixture-${inCoin.key}-${outCoin.key}-2500000000`, "the quote that was asked for is the one that is sent");
  assert.deepEqual([sent[0]!.coins.in.symbol, sent[0]!.coins.out.symbol, sent[0]!.walletAddress], [inCoin.symbol, outCoin.symbol, signer.address]);
  assert.deepEqual([sent.length, signed.length], [1, 0]);
});
