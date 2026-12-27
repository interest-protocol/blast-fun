import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";

import { BLAST_DEPLOYMENTS } from "@interest-protocol/blast-sdk/deployments";
import { previewBuy, previewSell } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag } from "@mysten/sui/utils";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { SocialTradeCoin, SocialTradeQuoteRequest } from "@blast/core/modules/social/contracts/trades.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE, tradeFixtureCurve } from "../../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { fixturePrivySigner, fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../../test/fixtures/social/coins/swap-fixture.ts";
import { READY_PORTFOLIO } from "../../../../../test/fixtures/social/ready-portfolio.ts";
import { installTestDom, recordAnimations, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { TradeSendInput, TradeSendResult } from "../../trade/trade-kit.ts";
import type { LaunchpadSigner } from "#web/components/launchpad/transaction/signer.ts";
import type { SwapOpen } from "./swap-dialog-model.ts";
import type { SwapTradeEnd } from "./use-swap-trading.ts";

const signer = fixtureWalletSigner();
/** Who is here: their session and the wallet that signs. `seal` ends the id of every quote asked for that wallet. */
type Trader = Readonly<{ session: string; signer: LaunchpadSigner; seal: string }>;
const FIRST: Trader = { session: "first", signer, seal: "" };
// It pays its own network fee, as the first one does: nothing here answers for the sponsor.
const NEXT: Trader = { session: "next", signer: { ...fixturePrivySigner(), kind: "wallet" }, seal: "-next" };
const page: { chain: unknown; signerOf: (address: string) => LaunchpadSigner | null; SignerProvider: unknown; useWallet: unknown } = { chain: null, signerOf: () => null, SignerProvider: null, useWallet: null };
Object.assign(globalThis, { swapSignedTest: page });
// The node and the wallet are the only things faked: the route, the quote, the review and the bytes are the site's.
const fakes: Readonly<Record<string, string>> = {
  "use-launchpad-chain": "export const useLaunchpadChain = () => globalThis.swapSignedTest.chain;",
  CoinTradeSignerProvider: "export const CoinTradeSignerProvider = (props) => globalThis.swapSignedTest.SignerProvider(props); export const useCoinTradeWallet = () => globalThis.swapSignedTest.useWallet();",
};
registerHooks({ resolve(specifier, context, next) {
  const fake = fakes[/([^/]+?)(?:\.tsx?)?$/.exec(specifier)?.[1] ?? ""];
  return fake ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(fake)}` } : next(specifier, context);
} });

const { locks } = navigator;
const { document } = installTestDom();
// The test page has no locks of its own: trades of one wallet stand in line by them.
Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
const motion = recordAnimations();
const { act, createContext, use, useLayoutEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { LaunchpadSignerSourceProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { CurveTradeSetupContext } = await import("#web/components/launchpad/trade/curve-trade-context.ts");
const { createSessionSignerSource } = await import("#web/components/launchpad/trade/session-signer.ts");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { FeedOverlaysProvider } = await import("../../feed-ui/shell-bridge.tsx");
const { SocialViewerProvider, useSocialViewer } = await import("../../SignInGate.tsx");
const { useActiveWallet } = await import("../../use-active-wallet.ts");
const { SocialAccountContext } = await import("../../use-social-account.ts");
const { portfolioQuery, walletIdentityScope } = await import("../../queries.ts");
const { SwapHost } = await import("./SwapHost.tsx");
const { tradedCoin } = await import("./swap-dialog-model.ts");

const [, sui, kestrel] = FIXTURE_COINS as [never, (typeof FIXTURE_COINS)[number], (typeof FIXTURE_COINS)[number]];
const tradeCoin = (coin: Readonly<{ coinType: string; symbol: string }>, launch_id?: string): SocialTradeCoin =>
  ({ coin_type: coin.coinType, symbol: coin.symbol, name: coin.symbol, decimals: 9, icon_url: null, usd_price: null, presale_id: null, ...(launch_id ? { launch_id } : {}) });
const toad = tradeCoin({ coinType: TRADE_MEME_TYPE, symbol: "TOAD" }, TRADE_LAUNCH_ID);
const config = { network: "mainnet" as const, mode: "production" as const, baseUrl: "http://127.0.0.1:1", manifest: BLAST_DEPLOYMENTS.mainnet! };

/** What the session's one wallet read answers. It names the signer, the balances on screen and the wallet a late signature is checked against. */
const walletRead = (trader: Trader) => ({ address: trader.signer.address, signer: "wallet" as const, fee: "sponsored" as const, coins: null, as_of_ms: 1 });
const TradeWallet = createContext<unknown>(null);
const useTradeWallet = () => use(TradeWallet);
page.useWallet = useTradeWallet;
/** As the site's: every form asks its own signer source, which names no wallet once the form is gone. */
function SignerProvider({ children }: Readonly<{ children: ReactNode }>) {
  const viewer = useSocialViewer();
  const { wallet, isPending } = useActiveWallet();
  const connected = wallet?.address ? page.signerOf(wallet.address) : null;
  const [session] = useState(createSessionSignerSource);
  useLayoutEffect(() => session.update(connected));
  useLayoutEffect(() => () => session.update(null), [session]);
  const shown = {
    signedIn: viewer.signedIn, pending: viewer.signedIn && (viewer.sessionPending || isPending), identity: connected ? `${viewer.sessionIdentity}:${connected.address}` : "",
    address: connected?.address ?? null, network: "mainnet", problem: null, retry() {},
  };
  return <LaunchpadSignerSourceProvider source={session.source}><TradeWallet value={shown}>{children}</TradeWallet></LaunchpadSignerSourceProvider>;
}
page.SignerProvider = SignerProvider;

/** Holds an answer until the test lets it go. */
function gate() {
  let release = () => {};
  let shut: Promise<void> | null = null;
  return {
    get passed() { return shut ?? Promise.resolve(); },
    hold() { shut = new Promise((resolve) => { release = resolve; }); },
    open() { shut = null; release(); },
  };
}

const token = async () => null;
/** The first account has two wallets, so only the wallet read tells which of them is active. */
const linked = ({ session }: Trader) => session === FIRST.session ? [FIRST, NEXT] : [NEXT];

async function open(t: TestContext, request: SwapOpen, curves: boolean, launch: Parameters<typeof createTradeFixtureChain>[0] = {}) {
  const signed: Uint8Array[] = [];
  const quotes: SocialTradeQuoteRequest[] = [];
  const sent: TradeSendInput[] = [];
  /** The trades that filled, as the page behind the window hears of them. */
  const ends: SwapTradeEnd[] = [];
  const toasts: string[] = [];
  /** Where the window led: closed, and the page it opened. */
  const left: string[] = [];
  const router = { push: (path: string) => { left.push(path); } };
  const gates = { quote: gate(), wallet: gate(), balance: gate(), signature: gate(), trade: gate(), lookup: gate() };
  let here: Trader | null = FIRST;
  const chain = createTradeFixtureChain({ meme: { [FIRST.signer.address]: 5_000_000_000_000n, [NEXT.signer.address]: 5_000_000_000_000n }, ...launch });
  page.chain = { client: chain.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" };
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    // Every answer is about whoever asked, also when it comes after they left.
    const asker = here;
    if (path.includes("/trades/quote")) {
      const body = JSON.parse(String(init?.body)) as SocialTradeQuoteRequest;
      quotes.push(body);
      await gates.quote.passed;
      const quote = fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now());
      // A visitor is shown a price, never one to trade on.
      return Response.json({ ...quote, quote_id: asker && quote.quote_id && quote.quote_id + asker.seal });
    }
    if (asker === null) return Response.json({}, { status: 401 });
    if (path.includes("balance_coin")) {
      await gates.balance.passed;
      return Response.json({ address: asker.signer.address, coin_type: new URL(path, "https://blast.test").searchParams.get("balance_coin"), atoms: "412380000000", as_of_ms: Date.now() });
    }
    if (path.includes("identity=1")) {
      await gates.wallet.passed;
      return Response.json(walletRead(asker));
    }
    if (path.includes("/me/portfolio")) return Response.json(READY_PORTFOLIO);
    if (path.includes("/trades/coins?")) return Response.json({ coins: [toad], next_cursor: null });
    await gates.lookup.passed;
    return Response.json({}, { status: 503 });
  });
  const watched = (trader: Trader) => ({ ...trader.signer, signTransaction: async (bytes: Uint8Array) => {
    signed.push(bytes);
    await gates.signature.passed;
    return trader.signer.signTransaction(bytes);
  } });
  const signers = new Map([FIRST, NEXT].map((trader) => [trader.signer.address, watched(trader)]));
  page.signerOf = (address) => signers.get(address) ?? null;
  const tradeKit = { send: async (ask: TradeSendInput) => { sent.push(ask); await gates.trade.passed; return answers.shift() ?? { status: "traded" }; } };
  const answers: TradeSendResult[] = [];
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    for (const each of Object.values(gates)) each.open();
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    window.localStorage.clear();
  });
  // The first wallet, and what it holds, is already on the page when the window opens.
  const firstRead = queryKeys.me.walletIdentity(walletIdentityScope({ sessionIdentity: FIRST.session, callsign: FIRST.session }));
  client.setQueryData(firstRead, walletRead(FIRST));
  client.setQueryData(portfolioQuery(token, undefined, true, FIRST.signer.address).queryKey, READY_PORTFOLIO);
  let opened: (SwapOpen & Readonly<{ id: number }>) | null = { ...request, id: 1 };
  /** Draws the page for whoever is here. The window is never taken away, but another wallet gets a new form in it. */
  const draw = async (reading = false) => {
    await act(async () => root.render(withQueryClient(client, (
    <AppRouterContext value={router as never}>
      <SocialViewerProvider accountId={reading ? null : here?.session} callsign={reading ? null : here?.session} getAccessToken={token} sessionIdentity={here?.session} sessionPending={reading} signedIn={here !== null}>
        <SocialAccountContext value={here === null || reading ? { status: reading ? "loading" : "signed_out", account: null, refresh() {} }
          : { status: "ready", account: { account_id: here.session, wallets: linked(here).map(({ signer: { address } }) => ({ kind: "external", address })) } as never, refresh() {} }}>
          <FeedOverlaysProvider value={{ tradeKit: tradeKit as never } as never}>
            <CurveTradeSetupContext value={curves ? { availability: { status: "available", config }, connection: { privyAppId: null, nonce: "" } } : null}>
              <ToastRoute show={(title) => { toasts.push(title); }}><SwapHost request={opened} onClose={() => { left.push("closed"); }} onTraded={(end) => { ends.push(end); }} /></ToastRoute>
            </CurveTradeSetupContext>
          </FeedOverlaysProvider>
        </SocialAccountContext>
      </SocialViewerProvider>
    </AppRouterContext>
    ))));
    await act(async () => motion.finishAll());
  };
  await draw();
  await waitFor(() => document.querySelector('[role="dialog"]'), "the Swap window", 5_000);
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const button = () => dialog().querySelector<HTMLButtonElement>("[data-trade]")!;
  const amountField = () => waitFor(() => { const input = dialog().querySelector<HTMLInputElement>('input[inputmode="decimal"]'); return input && !input.readOnly && input; }, "a form to type in", 5_000);
  const type = async (field: HTMLInputElement, text: string) => act(async () => { setInputValue(field, text); field.dispatchEvent(testEvent("input")); });
  const pressable = (verb: string) => button().textContent === verb && button().getAttribute("aria-disabled") !== "true";
  const click = async (verb: string) => {
    await waitFor(() => pressable(verb), `${verb}, not ${button().textContent}`, 5_000);
    await act(async () => { button().focus(); button().click(); });
  };
  const settle = () => act(async () => settleQueries(client));
  const onlyBalancesPending = () => {
    const busy = client.getQueryCache().findAll({ fetchStatus: "fetching" });
    return busy.length > 0 && busy.every(({ queryKey }) => queryKey.includes("balance"));
  };
  const press = async (verb: string) => {
    await click(verb);
    await settle();
  };
  const enter = async (amount: string) => type(await amountField(), amount);
  return {
    signed, quotes, sent, ends, answers, toasts, left, gates, chain, onlyBalancesPending, amountField, pressable, enter, click, press, settle,
    get dialog() { return dialog(); },
    /** Types `amount` and a slippage of 3%, waits for the button named `verb` and presses it. */
    trade: async (amount: string, verb: string) => {
      await enter(amount);
      await act(async () => dialog().querySelector<HTMLElement>('[aria-expanded="false"]')!.click());
      await act(async () => dialog().querySelector<HTMLElement>('[aria-label^="Edit max slippage"]')!.click());
      const slippage = dialog().querySelector<HTMLInputElement>('input[aria-label="Max slippage"]')!;
      await type(slippage, "3");
      await press(verb);
    },
    /** The first trader signs out and the next one signs in; `reading`: their account is still being read. */
    become: async (trader: Trader, reading = false) => {
      here = null;
      await draw();
      here = trader;
      await draw(true);
      if (reading) return;
      await draw();
    },
    /** The first wallet drops out for a moment and comes back. */
    blink: async () => {
      await draw(true);
      await draw();
    },
    /** The answer to which launch a picked coin belongs to. */
    launchFound: () => act(async () => {
      const queryKey = queryKeys.workspace.curveLaunch("mainnet", TRADE_MEME_TYPE);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, TRADE_LAUNCH_ID);
    }),
    /** The trader closes the window, and opens it again for another coin. */
    reopen: async (next: SwapOpen) => {
      opened = null;
      await draw();
      opened = { ...next, id: 2 };
      await draw();
      await waitFor(() => document.querySelector('[role="dialog"]'), "the window again", 5_000);
    },
    /** The same account, with another of its wallets active. */
    relink: async (trader: Trader) => {
      here = { ...trader, session: FIRST.session };
      await act(async () => { await client.invalidateQueries({ queryKey: firstRead }); });
      await draw();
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

const PAID_IN_ANOTHER = { quoteType: kestrel.coinType, quoteMetadata: { id: "0x9", name: kestrel.name, symbol: kestrel.symbol, decimals: 9, description: "", iconUrl: null } };

test("a buy on a curve paid in another coin leads to the coin's page, with or without an amount", async (t) => {
  const { enter, press, pressable, dialog, signed, quotes, sent, left } = await open(t, { to: toad }, true, PAID_IN_ANOTHER);
  await waitFor(() => pressable("Open TOAD’s page"), "the way to its page", 5_000);
  await enter("2.5");
  assert.doesNotMatch(dialog.textContent!, /No market yet/);
  await press("Open TOAD’s page");
  assert.deepEqual(left, ["closed", coinPagePath(TRADE_MEME_TYPE)]);
  assert.deepEqual([signed.length, quotes.length, sent.length], [0, 0, 0], "nothing priced, signed or sent");
});

test("a sale on a curve paid in another coin signs for that coin, and says so", async (t) => {
  const { trade, dialog, signed, quotes, sent, ends } = await open(t, { from: toad }, true, PAID_IN_ANOTHER);
  await waitFor(() => dialog.textContent!.includes(kestrel.symbol), "the coin the sale pays out", 5_000);
  await trade("1200", "Sell TOAD");
  await waitFor(() => signed.length, "a signature", 5_000);
  assert.deepEqual(curveCall(signed[0]!), { call: "sell", coins: [TRADE_MEME_TYPE, normalizeStructTag(kestrel.coinType)], numbers: [at3Percent(previewSell(tradeFixtureCurve(), 1_200_000_000_000n, 200n).quoteOutNet), 1_200_000_000_000n] });
  assert.deepEqual([signed.length, quotes.length, sent.length], [1, 0, 0], "one signature, and nothing asked of the aggregator");
  const { inCoin, outCoin, onCurve } = await waitFor(() => ends[0], "the sale is over", 5_000);
  assert.equal(tradedCoin({ pay: inCoin, get: outCoin, onCurve }).side, "sell", "the page hears of a sale, not of a buy of the other coin");
});

for (const late of [false, true]) test(`a swap that Sui confirms ${late ? "after its form was free is no fill of what the form holds now" : "in time is a fill like any other"}`, async (t) => {
  const { enter, press, amountField, answers, sent, ends } = await open(t, { to: tradeCoin(kestrel) }, false);
  let now: "pending" | "confirmed" = "pending";
  answers.push({ status: "pending", title: "Sent", digest: "late", recheck: async () => now });
  await enter("2.5");
  await press(`Buy ${kestrel.symbol}`);
  await waitFor(() => sent.length, "the trade", 5_000);
  assert.equal(ends.length, 0);
  const real = Date.now;
  if (late) t.mock.method(Date, "now", () => real() + 31_000);
  now = "confirmed";
  await act(async () => window.dispatchEvent(testEvent("focus")));
  await amountField();
  assert.equal(ends.length, late ? 0 : 1);
});

for (const payer of ["blast", "wallet"] as const) test(`a sent swap can land for as long as ${payer === "blast" ? "Blast's" : "the wallet's own"} fee holds`, async (t) => {
  const { useLateSwap } = await import("../../trade/late-swaps.ts");
  const { enter, press, answers, sent } = await open(t, { to: tradeCoin(kestrel) }, false);
  const host = document.body.appendChild(document.createElement("div"));
  const [root, client] = [createRoot(host), createTestQueryClient()];
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  });
  function Said() {
    return useLateSwap(FIRST.signer.address);
  }
  await act(async () => root.render(withQueryClient(client, <Said />)));
  answers.push({ status: "pending", title: "Sent", digest: payer, payer });
  await enter("2.5");
  await press(`Buy ${kestrel.symbol}`);
  await waitFor(() => sent.length && /An earlier swap may still go through/.test(host.textContent!), "the trade", 5_000);
  const real = Date.now;
  for (const [minutes, over] of [[16, payer === "blast"], [49 * 60, true]] as const) {
    t.mock.method(Date, "now", () => real() + minutes * 60_000);
    await act(async () => window.dispatchEvent(testEvent("focus")));
    await waitFor(() => (host.textContent === "") === over, `what is said after ${minutes} minutes`, 5_000);
  }
});

test("a pair of two coins that turns to SUI for its curve opens empty: no number the trader did not type", async (t) => {
  const { dialog, amountField, signed, quotes } = await open(t, { from: tradeCoin(kestrel), to: toad }, true);
  await waitFor(() => !dialog.textContent!.includes(kestrel.symbol), "SUI as the coin that pays", 5_000);
  assert.equal((await amountField()).value, "");
  assert.deepEqual([signed.length, quotes.length], [0, 0]);
});

/** On 2026-12-25 the window itself had the ring after a pick, and the header's portfolio button behind it one too. */
for (const [how, launch, shows] of [["SUI", {}, "Blast curve"], ["another coin", PAID_IN_ANOTHER, "Open TOAD’s page"]] as const) {
  test(`a coin picked with Enter, on a curve paid in ${how}, leaves the keyboard in the amount and never behind the window`, async (t) => {
    const behind = document.body.appendChild(document.createElement("button"));
    t.after(() => behind.remove());
    behind.focus();
    const swap = await open(t, {}, true, launch);
    // Left to fail, the lookup of the coin's curve would sometimes be over before the answer below.
    swap.gates.lookup.hold();
    let ringed = 0;
    behind.addEventListener("focus", () => { ringed += 1; });
    await swap.amountField();
    const select = [...swap.dialog.querySelectorAll("button")].find((button) => button.textContent === "Select coin")!;
    await act(async () => { select.focus(); select.click(); });
    const search = swap.dialog.querySelector<HTMLInputElement>('[aria-label="Search coins"]')!;
    await waitFor(() => document.activeElement === search, "the keyboard in the search");
    await act(async () => { setInputValue(search, "toad"); search.dispatchEvent(testEvent("input")); });
    await waitFor(() => swap.dialog.querySelector('[aria-label^="TOAD"]'), "the coin in the list", 5_000);
    await act(async () => { search.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await waitFor(() => !swap.dialog.querySelector('[aria-label="Search coins"]'), "the form again");
    await swap.launchFound();
    await waitFor(() => swap.dialog.textContent!.includes(shows), shows, 5_000);
    const amount = await swap.amountField();
    await waitFor(() => document.activeElement === amount, "the keyboard in the amount");
    assert.equal(ringed, 0, "nothing behind the window got the keyboard");
  });
}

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

/** `told`: how many of two landed trades the account that is here hears of, its last wallet's and its own. */
const TRADERS = [["another account", "become", 1], ["another wallet of the same account", "relink", 2]] as const;

for (const [who, arrive, told] of TRADERS) {
  test(`a swap pressed for one wallet is never sent for ${who}`, async (t) => {
    const swap = await open(t, { to: tradeCoin(kestrel) }, false);
    const { quotes, sent, gates } = swap;
    await swap.enter("2.5");
    await waitFor(() => swap.pressable("Buy KSTL"), "a button for the first wallet", 5_000);
    const asked = quotes.length;
    gates.quote.hold();
    await swap.click("Buy KSTL");
    await waitFor(() => quotes.length > asked, "the price asked for the press", 5_000);
    await swap[arrive](NEXT);
    gates.quote.open();
    await swap.settle();
    assert.equal((await swap.amountField()).value, "", "the next wallet starts with an empty form");
    await swap.enter("2.5");
    await waitFor(() => swap.pressable("Buy KSTL"), "a button for the next wallet", 5_000);
    assert.equal(sent.length, 0, "the press ended with the wallet it was made for");
    await swap.press("Buy KSTL");
    await waitFor(() => sent.length, "the next wallet's trade", 5_000);
    assert.deepEqual([sent.length, sent[0]!.walletAddress, sent[0]!.quote.quote_id], [1, NEXT.signer.address, "q1.fixture-sui-kstl-2500000000-next"]);
  });

  test(`a curve trade signed too late is not sent once ${who} is here`, async (t) => {
    const swap = await open(t, { to: toad }, true);
    const { signed, gates, chain } = swap;
    await swap.enter("2.5");
    gates.signature.hold();
    await swap.click("Buy TOAD");
    await waitFor(() => signed.length, "the first wallet's signature request", 5_000);
    await swap[arrive](NEXT);
    gates.signature.open();
    await swap.settle();
    // The next wallet still has a trade on its way, so this press waits in line first.
    const landed = Promise.withResolvers<void>();
    void navigator.locks.request(`blast:trade:${NEXT.signer.address}`, () => landed.promise);
    await swap.enter("2.5");
    const pressedAt = Date.now();
    await swap.press("Buy TOAD");
    await waitFor(() => Date.now() - pressedAt > 300, "a wait long enough to count", 5_000);
    assert.equal(signed.length, 1, "it waits for the trade before it");
    landed.resolve();
    await waitFor(() => /Bought/.test(swap.dialog.textContent!), "the next wallet's trade", 5_000);
    assert.deepEqual([signed.length, Transaction.from(signed[1]!).getData().sender], [2, NEXT.signer.address]);
    assert.equal(chain.calls.execute, 1, "the first wallet's trade never left the page");
    assert.deepEqual(Object.keys(window.localStorage).filter((key) => key.startsWith("blast:open-trade:")), [], "so nobody looks for it either");
  });

  test(`a swap that went through says so to the wallet that pressed it, never to ${who}`, async (t) => {
    const swap = await open(t, { to: tradeCoin(kestrel) }, false);
    const { sent, gates } = swap;
    await swap.enter("2.5");
    gates.trade.hold();
    await swap.click("Buy KSTL");
    await waitFor(() => sent.length, "the first wallet's trade", 5_000);
    await swap[arrive](NEXT);
    gates.trade.open();
    await swap.settle();
    assert.doesNotMatch(swap.dialog.textContent!, /Bought/);
    await swap.enter("2.5");
    await swap.press("Buy KSTL");
    await waitFor(() => /Bought/.test(swap.dialog.textContent!), "the next wallet's own trade", 5_000);
    assert.deepEqual(sent.map((ask) => ask.walletAddress), [FIRST.signer.address, NEXT.signer.address]);
  });

  test(`a curve trade Sui is slow to settle locks nothing for ${who}`, async (t) => {
    const swap = await open(t, { to: toad }, true);
    const { signed, toasts, chain } = swap;
    Object.assign(chain.state, { execution: "unknown", confirmation: "pending" });
    await swap.enter("2.5");
    await swap.click("Buy TOAD");
    await waitFor(() => /Checking your last buy/.test(swap.dialog.textContent!), "a trade with no known end", 5_000);
    await swap[arrive](NEXT);
    assert.doesNotMatch(swap.dialog.textContent!, /Checking your last buy/);
    Object.assign(chain.state, { execution: "complete", confirmation: "checkpointed" });
    await swap.enter("2.5");
    await swap.press("Buy TOAD");
    await waitFor(() => /Bought/.test(swap.dialog.textContent!), "the next wallet's own trade", 5_000);
    assert.deepEqual(signed.map((bytes) => Transaction.from(bytes).getData().sender), [FIRST.signer.address, NEXT.signer.address]);
    await waitFor(() => toasts.filter((title) => title === "Bought TOAD").length === told, "the message in the corner", 10_000);
  });
}

test("a wallet that drops out for a moment keeps its form, and the trade open in it", async (t) => {
  const swap = await open(t, { to: toad }, true);
  const { signed, gates, chain } = swap;
  await swap.enter("2.5");
  gates.signature.hold();
  await swap.click("Buy TOAD");
  await waitFor(() => signed.length, "the signature request", 5_000);
  await swap.blink();
  assert.equal(swap.pressable("Buy TOAD"), false, "one press is one trade");
  gates.signature.open();
  await waitFor(() => /Bought/.test(swap.dialog.textContent!), "the trade", 5_000);
  assert.deepEqual([signed.length, chain.calls.execute], [1, 1]);
});

test("a curve trade open in the wallet is sent, and says so in the corner, when its trader closed the window", async (t) => {
  const swap = await open(t, { to: toad }, true);
  const { signed, toasts, gates, chain } = swap;
  await swap.enter("2.5");
  gates.signature.hold();
  await swap.click("Buy TOAD");
  await waitFor(() => signed.length, "the signature request", 5_000);
  await swap.reopen({ to: tradeCoin(kestrel) });
  assert.match(swap.dialog.textContent!, /KSTL/, "another form took its place");
  gates.signature.open();
  await waitFor(() => toasts.includes("Bought TOAD"), "the message in the corner", 5_000);
  assert.deepEqual([signed.length, chain.calls.execute], [1, 1]);
});

test("Swap starts empty for the next account, and waits for its wallet's balance", async (t) => {
  const swap = await open(t, { to: tradeCoin(kestrel) }, false);
  await waitFor(() => swap.pressable("Buy KSTL"), "a button for the first wallet", 5_000);
  swap.gates.wallet.hold();
  swap.gates.balance.hold();
  await swap.become(NEXT);
  assert.equal((await swap.amountField()).value, "", "the last trader's amount is gone before the next wallet is read");
  await swap.enter("2.5");
  swap.gates.wallet.open();
  await waitFor(() => swap.onlyBalancesPending(), "everything but the next wallet's balance", 5_000);
  assert.match(swap.dialog.textContent!, /Balance Checking balance/);
  assert.equal(swap.pressable("Buy KSTL"), false);
  swap.gates.balance.open();
  await waitFor(() => swap.pressable("Buy KSTL"), "a button for the next wallet", 5_000);
  assert.equal((await swap.amountField()).value, "2.5", "what they typed meanwhile stays");
});

test("on a curve, what the last wallet held is gone and Swap waits for the next one", async (t) => {
  const swap = await open(t, { to: toad }, true);
  await waitFor(() => swap.pressable("Buy TOAD") && /100\sSUI/.test(swap.dialog.textContent!), "the first wallet's balance", 5_000);
  await act(async () => [...swap.dialog.querySelectorAll("button")].find((each) => each.textContent === "Max")!.click());
  assert.equal((await swap.amountField()).value, "100");
  await swap.become(NEXT, true);
  assert.equal(swap.pressable("Buy TOAD"), false);
  assert.doesNotMatch(swap.dialog.textContent!, /1[02]0?\sSUI/, "neither the read balance nor the page's older one");
  assert.equal((await swap.amountField()).value, "", "a Max of another wallet is no amount");
  assert.match(swap.dialog.textContent!, /Balance Checking balance/);
});
