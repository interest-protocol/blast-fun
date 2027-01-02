import assert from "node:assert/strict";
import test from "node:test";

import { GrpcCoreClient } from "@mysten/sui/grpc";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeStructTag, toBase64 } from "@mysten/sui/utils";

import type { ReactNode } from "react";

import { NO_PAYMENT } from "../../../../test/fixtures/launchpad/trade/no-payment.ts";
import { installTestDom, recordAnimations, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import type { LastTrade } from "#web/components/launchpad/trade/use-open-trade.ts";
import type { CoinSheetTrading, TradeAsk } from "./SwapForm";
import type { TradeSideRequest } from "./coin-trade-visibility.ts";
import type { SignerSource } from "#web/components/launchpad/transaction/controller.ts";
import type { LaunchpadSigner } from "#web/components/launchpad/transaction/signer.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { LaunchpadSignerProvider, LaunchpadSignerSourceProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { forgetCredential, saveCredential } = await import("#web/components/launchpad/trade/orders/aftermath-orders.ts");
const { aftermathAnswer, builtOffline, ORDER_WALLET, orderTried } = await import("../../../../test/fixtures/launchpad/aftermath-order.ts");
const { dropOpenTrade, keepOpenTrade, leaveOpenTrade, leftOpen } = await import("#web/components/launchpad/trade/open-trade.ts");
const { pauseMarket, publishMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { BALANCE_FAILED, typedAmount } = await import("#web/components/social/trade/trade-ticket.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { CoinTradeSignerProvider } = await import("#web/components/launchpad/trade/CoinTradeSignerProvider.tsx");
const { WalletSessionProvider } = await import("#web/components/social/WalletSession.tsx");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { TradeRail } = await import("#web/components/launchpad/trade/TradeRail.tsx");
const { SwapForm } = await import("./SwapForm");
const { CoinSheet } = await import("./CoinSheet");
const { CoinTradeRequest } = await import("./coin-trade-visibility.ts");

const usd = FIXTURE_COINS[0]!;
const sui = FIXTURE_COINS[1]!;
const coin = FIXTURE_COINS[2]!;

const POOL = `0x${"9".repeat(64)}`;
/** What the page says the coin is worth, in what, and what Sui says when that is another cap; null when Sui does not answer. */
let page: Readonly<{ cap: number; quote: typeof usd }> = { cap: 0, quote: usd };
let onChain: number | null | undefined;

/** The coin at `cap`: 800M coins, so its price moves with it. */
const marketAt = (cap: number, quote = usd) => {
  page = { cap, quote };
  publishMarket(coin.coinType, { observed: 1, poolKey: `cetus:${POOL}`, cap, quotePerToken: cap / 800_000_000, quoteUsd: quote.price, quote });
};

/** Its pool as a Sui node answers. */
async function poolObjects({ objectIds }: Readonly<{ objectIds: readonly string[] }>) {
  assert.deepEqual(objectIds, [POOL, "0x6"]);
  if (onChain === null) throw new Error("no answer");
  const atoms = (onChain ?? page.cap) / 800_000_000 * 10 ** (page.quote.decimals - coin.decimals);
  const pool = { objectId: POOL, type: `0x1::pool::Pool<${coin.coinType}, ${page.quote.coinType}>`, json: { current_sqrt_price: String(BigInt(Math.round(Math.sqrt(atoms) * 2 ** 64))), liquidity: "1", is_pause: false } };
  return { objects: [pool, { type: "0x2::clock::Clock", json: { timestamp_ms: String(Date.now()) } }] };
}

const ME = ORDER_WALLET;
const OTHER = `0x${"8".repeat(64)}`;
const PLACE = { coin: coin.coinType, address: ME };
type Sending = Readonly<{ transaction: Uint8Array }>;
/** A node answers about the transaction it was sent. */
const digestOf = (bytes: Uint8Array) => TransactionDataBuilder.getDigestFromBytes(bytes);

/** Answers which wallet the account uses; `null` when it cannot be read. */
function accountWallet(t: test.TestContext, read: () => string | null) {
  const answer = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (!String(url).includes("identity=1")) return answer(url, init);
    const address = read();
    return address ? Response.json({ address, signer: "wallet", fee: "wallet", coins: null, as_of_ms: 1 }) : new Response("{}", { status: 500 });
  });
}

type Ticket = Readonly<{ tab: "Limit" | "DCA"; side: "buy" | "sell"; phone?: boolean; signers?: SignerSource; toasts?: string[]; tones?: (string | undefined)[]; subs?: (string | undefined)[]; host?: "swap" | "rail"; quote?: bigint; coinPage?: boolean;
  /** What the page's coin list says the wallet holds of the traded coin. */
  listed?: bigint;
  /** A coin from outside Blast: no sale behind it. */
  outside?: boolean;
  /** Its pool trades against SUI, which the page's list names with no balance: it asked for the wallet, not for its coins. */
  suiPool?: boolean;
  /** The Market side's own trade, for a test about the way back to it. */
  market?: Readonly<{ controllers?: typeof railControllers; lastTrade?: LastTrade; trade?: CoinSheetTrading["trade"]; amount?: string; quoted?: () => void }>;
  /** The wallet the account menu answers with. */
  account?: () => string | null }>;

/** A Market side that stands still: these tests are about the tickets beside it. */
function stillController(direction: "buy" | "sell") {
  const state = { phase: "editing" as const, input: { launchId: "0x1", direction, amount: "", slippageBps: 100n }, attempt: 0, notice: null };
  return { getState: () => state, subscribe: () => () => {}, onInvalidate: () => () => {}, edit() {}, submit: (): void => assert.fail("an order must never trade at market"), chooseSigner() {}, cancel() {}, approve: () => assert.fail("an order must never approve a trade at market"), recheck() {}, acknowledge() {} };
}
const railControllers = { buy: stillController("buy"), sell: stillController("sell") };
const railAsset = { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, quote: { coinType: usd.coinType, symbol: usd.symbol, decimals: usd.decimals, iconUrl: null } };
const PLENTY = 10n ** 18n;
const RAIL_ESTIMATE = { receive: "1", minimum: "1", minimumAtomic: 1n };

/** The coin page's own rail, the ticket's other host. */
function Rail({ first, quote, market }: Readonly<{ first: "buy" | "sell"; quote: bigint; market?: Ticket["market"] }>) {
  const [direction, setDirection] = useState(first);
  return <AppRouterContext value={{} as never}><TradeRail session={{ controllers: market?.controllers ?? railControllers, lastTrade: market?.lastTrade, direction, setDirection, balances: { quote, meme: PLENTY }, refresh() {}, rereadBalances() {} }} asset={railAsset}
    ready reading={false} problem={null} payment={NO_PAYMENT} estimate={() => market ? RAIL_ESTIMATE : null} /></AppRouterContext>;
}

/** The pooled coin's page, whose Buy and Sell turn. */
function Swap({ first, listed, outside, quote, market }: Readonly<{ first: "buy" | "sell"; listed: bigint; outside: boolean; quote: typeof usd; market?: Ticket["market"] }>) {
  const [side, setSide] = useState(first);
  const traded = { ...coin, atoms: listed, ...(outside ? { key: coin.coinType, presale: null } : {}) };
  const [inCoin, outCoin] = side === "buy" ? [quote, traded] : [traded, quote];
  return <SwapForm active persistent focus={traded.key} inCoin={inCoin} outCoin={outCoin} field={typedAmount(market?.amount ?? "", inCoin.decimals)} onField={() => undefined}
    detail={false} onDetail={() => undefined} onFlip={() => setSide((now) => now === "buy" ? "sell" : "buy")} onPick={() => undefined} hidden={false} walletFee="sponsored"
    trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [],
      requestQuote: async (body) => { market?.quoted?.(); return { status: "ok", body: fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()), httpStatus: 200 }; },
      trade: market?.trade ?? (async () => assert.fail("an order must never trade at market")) }} />;
}

/** What signs around `form`: `signers`, the coin page's own wallet, or none that a test needs. */
function signedBy(form: ReactNode, signers: SignerSource | undefined, coinPage: boolean) {
  if (signers) return <LaunchpadSignerSourceProvider source={signers}>{form}</LaunchpadSignerSourceProvider>;
  if (coinPage) return <WalletSessionProvider><CoinTradeSignerProvider privyAppId={null} network="mainnet" nonce="">{form}</CoinTradeSignerProvider></WalletSessionProvider>;
  return <LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>{form}</LaunchpadSignerProvider>;
}

/** The real ticket on a coin worth $1.6M, open on `tab`, with what a person can do to it. */
async function openTicket(t: test.TestContext, { tab, side, phone = false, signers, toasts = [], tones = [], subs = [], host = "swap", quote = PLENTY, coinPage = false, listed = coin.atoms, outside = false, suiPool = false, account = () => ME, market }: Ticket) {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: phone && query.includes("760px") }));
  marketAt(1_600_000, suiPool ? sui : usd);
  if (!signers && !coinPage) accountWallet(t, account);
  const container = document.createElement("div");
  // Sheets open inside the site's own root.
  container.setAttribute("data-blast-ui", "");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let open = true;
  const close = async () => {
    if (!open) return;
    open = false;
    await act(async () => root.unmount());
    publishMarket(coin.coinType, null);
    client.clear();
    container.remove();
  };
  t.after(close);
  // What one test sent is not the next one's last trade.
  t.after(() => { for (const { digest } of leftOpen(PLACE)) dropOpenTrade(PLACE, digest); });
  const form = host === "rail" ? <Rail first={side} quote={quote} market={market} /> : <Swap first={side} listed={listed} outside={outside} quote={suiPool ? { ...sui, atoms: 0n } : usd} market={market} />;
  await act(async () => root.render(withQueryClient(client, <ToastRoute show={(title, options) => { toasts.push(title); tones.push(options?.tone); subs.push(options?.sub); }}><SocialViewerProvider signedIn getAccessToken={async () => null}>{signedBy(form, signers, coinPage)}</SocialViewerProvider></ToastRoute>)));
  const tabOf = (name: string) => container.querySelector<HTMLElement>(`[role="tab"]:is([aria-label^="${name}"], [id$="-tab-${name}"])`)!;
  const choose = (name: string) => act(async () => tabOf(name).click());
  await choose(tab);
  // The ticket reads the header's wallet when it opens, and what belongs to a wallet (a recipient) starts over with it.
  await act(async () => settleQueries(client));
  const ticket = container.querySelector<HTMLElement>("[data-order-mode]")!;
  const field = (name: string) => ticket.querySelector<HTMLInputElement>(name.startsWith("[") ? name : `[id$="-order-${name}"]`)!;
  return {
    ticket,
    field,
    close,
    choose,
    tabOf,
    container,
    shown: () => container.querySelector("[data-order-mode]"),
    /** What a mouse or a key sends the button. */
    send: (...events: Event[]) => act(async () => { for (const event of events) ticket.querySelector("[data-trade]")!.dispatchEvent(event); }),
    /** Until every read has its answer, failed ones included. */
    settle: () => act(async () => settleQueries(client)),
    /** The account menu's wallet, read again. */
    rereadAccount: () => act(async () => { await client.invalidateQueries(); await settleQueries(client); }),
    /** What the row called `label` says; null without one. */
    row: (label: string) => [...ticket.querySelectorAll("dt")].find((name) => name.textContent === label)?.nextElementSibling?.textContent ?? null,
    text: (selector: string) => ticket.querySelector(selector)?.textContent ?? null,
    type: (name: string, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
      field(name).dispatchEvent(new window.Event("input", { bubbles: true }));
    }),
    press: (selector: string) => act(async () => ticket.querySelector<HTMLElement>(selector)!.click()),
  };
}

const mouse = (type: string, detail = 0) => new window.PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, detail });
const key = (type: string, name: string) => new window.KeyboardEvent(type, { bubbles: true, cancelable: true, key: name });
const DOWN = () => mouse("pointerdown");
const UP = () => [mouse("pointerup"), mouse("click", 1)];
const SPACE_UP = () => [key("keyup", " "), mouse("click")];

const PERCENT = '[aria-label^="Percent"]';
const PAY_COIN = '[aria-label^="Pay with"]';

test("a limit's market cap and percent write each other, and a percent follows the live cap", async (t) => {
  const { field, type, row } = await openTicket(t, { tab: "Limit", side: "buy" });
  assert.deepEqual([field("target").value, field(PERCENT).value], ["1,200,000", "25"]);
  await type("target", "800000");
  assert.equal(field(PERCENT).value, "50");
  assert.equal(row("Buy at $800K"), coin.symbol);
  await type(PERCENT, "12.5");
  assert.equal(field("target").value, "1,400,000");
  await type("target", "1599900");
  assert.equal(row("Buy at $1,599,900"), coin.symbol, "never the $1.6M it is at now");
  await type("target", "1599999.9999");
  assert.deepEqual([row("Buy at"), row("Buy brings")], ["$1,599,999.9999", coin.symbol], "a cap too long to share a row has its own");
  await type(PERCENT, "10");
  assert.equal(field("target").value, "1,440,000");
  await act(async () => marketAt(2_000_000));
  assert.deepEqual([field("target").value, field(PERCENT).value], ["1,800,000", "10"]);
});

test("a short balance marks the amount and the balance, any other refusal the amount alone", async (t) => {
  const { field, type, text } = await openTicket(t, { tab: "Limit", side: "sell" });
  const marked = () => [text("[data-trade]"), field("amount").getAttribute("aria-invalid"), text('[data-tone="down"]')?.startsWith("Balance") ?? false];
  await type("amount", "999999999");
  assert.deepEqual(marked(), [`Not enough ${coin.symbol}`, "true", true]);
  await type("amount", "-1");
  assert.deepEqual(marked().slice(1), ["true", false]);
  await type("amount", "");
  assert.deepEqual(marked(), ["Enter an amount", "false", false]);
});

test("a quick pick is marked only when the target is exactly there, on that side of now", async (t) => {
  const { type, press, row, ticket } = await openTicket(t, { tab: "Limit", side: "sell" });
  const marked = (label: string) => [...ticket.querySelectorAll(`[aria-label="${label}"] [aria-pressed="true"], [aria-label="${label}"] [aria-checked="true"]`)].map((node) => node.textContent);
  const STOP = "Sell when market cap falls to";
  assert.deepEqual(marked("Target market cap"), ["+100%"]);
  await press('[role="switch"][id$="-order-stop-on"]');
  assert.deepEqual(marked(STOP), ["−30%"]);
  assert.deepEqual([row("Sell at $3.2M"), row("Stop at $1.12M")], [usd.symbol, usd.symbol], "two ways out of one sale");
  await type("stop", "2080000");
  assert.deepEqual(marked(STOP), [], "30% above now is not −30%");
  await type("stop", "1120001");
  assert.deepEqual(marked(STOP), [], "nearly there is a target of the trader's own");
  await type("stop", "1120000");
  assert.deepEqual(marked(STOP), ["−30%"]);
});

test("a DCA says what it will do in its own figures", async (t) => {
  const { type, press, row } = await openTicket(t, { tab: "DCA", side: "buy" });
  const each = () => row("Each buy spends")?.replace("\u00a0", " ");
  assert.deepEqual([each(), row("How often"), row("First buy"), row("Last buy")], [usd.symbol, "Every hour", "Now", "In 4 hours"]);
  await type("amount", "10");
  await type("count", "3");
  assert.equal(each(), `≈ 3.33 ${usd.symbol}`, "a rounded figure says so");
  await type("count", "5");
  await type("every", "2");
  assert.deepEqual([each(), row("How often"), row("Last buy")], [`2 ${usd.symbol}`, "Every 2 hours", "In 8 hours"]);
  await press('[role="switch"][id$="-order-limit-on"]');
  assert.deepEqual([row("Number of buys"), row("Only below"), row("Last buy")], ["Up to 5", "$3.2M market cap", null], "a limit makes the buys a most and names no last one");
  assert.deepEqual([row("Starts"), row("First buy")], ["Now", null], "the limit may skip the first one too");
  // Astra, 2026-12-23: $1,950,001 read as "only below $2M".
  await type("limit", "1950001");
  assert.equal(row("Only below"), "≈ $1.95M market cap", "a rounded figure says so, in dollars too");
});

test("a length of time is never read as another one", async (t) => {
  const { type, text, field } = await openTicket(t, { tab: "Limit", side: "sell" });
  await type("amount", "5000");
  await type("expiry", "1.5");
  assert.equal(field("expiry").value, "1.5");
  assert.equal(text("[data-trade]"), "Expiry needs a whole number");
  await type("expiry", "1440");
  assert.equal(field("expiry").value, "1440");
  assert.equal(text("[data-trade]"), "Set a year or less", "1,440 days, not 144");
  await type("expiry", "1 5");
  assert.deepEqual([field("expiry").value, text("[data-trade]")], ["1 5", "Expiry needs a whole number"], "never 15");
  await type("expiry", "0000001440");
  assert.equal(field("expiry").value, "0000001440", "a pasted figure keeps its last digit");
});

test("a DCA to another wallet names it in full, and that it cannot be reversed", async (t) => {
  const { type, press, row, text } = await openTicket(t, { tab: "DCA", side: "buy" });
  const address = `0x${"ab".repeat(32)}`;
  await press('[role="switch"][id$="-order-recipient-on"]');
  await type("amount", "100");
  await type("recipient", "0xabc");
  assert.equal(text("[data-trade]"), "61 characters missing");
  assert.equal(row("All proceeds go to"), null, "half an address is nowhere to send money");
  await type("recipient", address);
  assert.deepEqual([row("All proceeds go to"), row("Once sent")], [address, "Cannot be reversed"]);
});

test("another wallet for a DCA stays when the trader's own is read late, and goes when that one changes", async (t) => {
  let account: string | null = null;
  const { ticket, type, press, row, rereadAccount } = await openTicket(t, { tab: "DCA", side: "buy", account: () => account });
  const address = `0x${"ab".repeat(32)}`;
  const on = () => ticket.querySelector('[role="switch"][id$="-order-recipient-on"]')!.getAttribute("aria-checked");
  await press('[role="switch"][id$="-order-recipient-on"]');
  await type("recipient", address);
  account = ME;
  await rereadAccount();
  assert.deepEqual([on(), row("All proceeds go to")], ["true", address]);
  account = `0x${"cd".repeat(32)}`;
  await rereadAccount();
  assert.deepEqual([on(), row("All proceeds go to")], ["false", null], "a recipient is chosen for one wallet");
});

/** A wallet that has signed Aftermath's terms, and what Aftermath is asked to create; `answer` is its reply. */
function orderDesk(t: test.TestContext, answer: (path: string, body: string) => Promise<Response>) {
  const address = ME;
  saveCredential(address, { bytes: "terms", signature: toBase64(Uint8Array.of(5, 0)) });
  t.after(() => forgetCredential(address));
  const signed: Uint8Array[] = [];
  let declining = false;
  let whileOpen: (signature: number, bytes: Uint8Array) => unknown = () => undefined;
  const signerOf = (owner: string): LaunchpadSigner => ({ kind: "wallet", label: "Test", address: owner, chain: "sui:mainnet", signTransaction: async (bytes) => {
    if (declining) throw new Error("User rejected the request");
    signed.push(bytes);
    const other = await whileOpen(signed.length, bytes);
    return { bytes: toBase64(other instanceof Uint8Array ? other : bytes), signature: "signature" };
  } });
  let signer: LaunchpadSigner | null = signerOf(address);
  let account: string | null = address;
  const asked: Record<string, unknown>[] = [];
  let tried: (bytes: Uint8Array) => unknown = () => assert.fail("no order was built");
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", async ({ transaction }: Sending) => tried(transaction));
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("/market/clock")) return new Response(String(Date.now()));
    if (path.includes("/api/social/prices")) {
      const history = { presale_id: null, coin_type: page.quote.coinType, tier: "5m", from_ms: 0, points: [], price_usd: String(page.quote.price), price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null, price_as_of_ms: Date.now() };
      return Response.json({ window: "1h", clock_ms: 1, prices: [history], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } });
    }
    if (!path.includes("/transactions/create-order")) return new Response("{}", { status: 500 });
    asked.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    tried = (bytes) => orderTried(path, String(init?.body), bytes);
    return answer(path, String(init?.body));
  });
  accountWallet(t, () => account);
  onChain = undefined;
  t.mock.method(GrpcCoreClient.prototype, "getObjects", poolObjects);
  return {
    asked, signed, address,
    /** What Sui says of the last order asked for when it is tried without a signature. */
    tryOrder: (bytes: Uint8Array) => tried(bytes),
    /** The market cap Sui answers with, whatever the page shows; null for no answer. */
    chainAt: (cap: number | null) => { onChain = cap; },
    /** The wallet that signs; null when it is gone. */
    connect: (owner: string | null) => { signer = owner === null ? null : signerOf(owner); },
    /** What happens between the trader's yes in the wallet and its answer, by the number of the signature. Bytes it gives back are what the wallet signed instead. */
    during: (next: typeof whileOpen) => { whileOpen = next; },
    /** The trader says no to every signature from now on. */
    decline: () => { declining = true; },
    /** The one the account menu names; null when it cannot be read. */
    choose: (owner: string | null) => { account = owner; },
    signers: { kinds: ["wallet"], current: () => signer, connect: async () => signer ?? Promise.reject(new Error("no wallet")) } satisfies SignerSource,
  };
}

const refused = async () => new Response("{}", { status: 500 });

test("a limit sell asks Aftermath for exactly what the ticket shows, and a refusal leaves it as it was", async (t) => {
  const { asked, signed, signers } = orderDesk(t, refused);
  const { type, press, text, field } = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await type("amount", "5000");
  await type("expiry", "2");
  assert.equal(text("[data-trade]"), "Place limit sell");
  await press("[data-trade]");
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.allocateCoinType, coin.coinType);
  assert.equal(asked[0]!.allocateCoinAmount, `${5_000n * 10n ** BigInt(coin.decimals)}n`);
  assert.equal(asked[0]!.outputToInputExchangeRate, 0.004, "twice the cap is twice the price");
  assert.equal(asked[0]!.expiryDurationMs, 2 * 86_400_000);
  assert.match(text('[role="alert"]') ?? "", /Nothing was sent/);
  assert.equal(field("amount").value, "5000", "a refusal keeps what was typed");
  assert.equal(signed.length, 0);
});

/** At $1.6M the coin costs $0.002: a limit buy waits 25% lower, a limit sell twice as high, each for a week; a DCA runs five times, an hour apart. */
const WEEK = { expiryDurationMs: 604_800_000 };
const HOURLY = { frequencyMs: 3_600_000, tradesAmount: 5, delayTimeMs: 0, maxAllowableSlippageBps: 100 };
const SPENDS_USD = { allocateCoinType: usd.coinType, allocateCoinAmount: "90000000n", buyCoinType: coin.coinType, isSponsoredTx: false };
const SPENDS_COIN = { allocateCoinType: coin.coinType, allocateCoinAmount: "5000000000000n", buyCoinType: usd.coinType, isSponsoredTx: false };
// One host draws the ticket for a coin on its curve ("rail") and for one in a pool ("swap"): the same figures must ask for the same order.
for (const host of ["rail", "swap"] as const) for (const [tab, side, amount, order] of [
  ["Limit", "buy", "90", { ...SPENDS_USD, ...WEEK, outputToInputExchangeRate: 1 / 0.0015 }],
  ["Limit", "sell", "5000", { ...SPENDS_COIN, ...WEEK, outputToInputExchangeRate: 0.004 }],
  ["DCA", "buy", "90", { ...SPENDS_USD, ...HOURLY, coinPerTradeAmount: "18000000n" }],
  ["DCA", "sell", "5000", { ...SPENDS_COIN, ...HOURLY, coinPerTradeAmount: "1000000000000n" }],
] as const) test(`${tab} ${side} asks for exactly the order on the ticket: ${host}`, async (t) => {
  const { asked, signers, address } = orderDesk(t, refused);
  const { type, press } = await openTicket(t, { tab, side, signers, host });
  await type("amount", amount);
  await press("[data-trade]");
  assert.deepEqual(asked, [{ walletAddress: address, ...order }]);
});

// Astra, 2026-12-23: pressed at a $3.2M target, the cap moved before the release, and a $4M target was sent.
for (const [how, begin, end] of [
  ["the mouse", DOWN, UP],
  ["the mouse, Shift tapped meanwhile", DOWN, () => [key("keydown", "Shift"), key("keyup", "Shift"), ...UP()]],
  ["Space", () => key("keydown", " "), SPACE_UP],
] as const) test(`the order placed with ${how} is the one on screen when the press began`, async (t) => {
  const { asked, signers } = orderDesk(t, refused);
  const { type, send } = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await type("amount", "5000");
  await send(begin());
  await act(async () => marketAt(2_000_000));
  await send(...end());
  assert.equal(asked[0]?.outputToInputExchangeRate, 0.004);
  // The next press is a new one, at the cap the ticket shows now.
  await send(DOWN(), ...UP());
  assert.equal(asked.length, 2);
  assert.equal(asked[1]!.outputToInputExchangeRate, 0.005);
});

for (const [how, begin, end] of [["the mouse", DOWN, UP], ["Space", () => key("keydown", " "), SPACE_UP]] as const) {
  test(`a wallet switched while ${how} is down never signs the other wallet's order`, async (t) => {
    const { asked, signed, signers, connect, address } = orderDesk(t, refused);
    const { type, send, text } = await openTicket(t, { tab: "Limit", side: "sell", signers });
    await type("amount", "5000");
    await send(begin());
    connect(OTHER);
    await send(...end());
    assert.deepEqual([asked.length, signed.length], [0, 0]);
    assert.match(text('[role="alert"]') ?? "", /Your wallet changed/);
    connect(address);
    await send(DOWN(), ...UP());
    assert.equal(asked[0]?.walletAddress, address);
  });
}

// Astra, 2026-12-23: the account menu had moved on, and the order went out for the wallet before it.
test("a wallet switched in the account menu never signs, though the old one still could", async (t) => {
  const { asked, signed, signers, choose } = orderDesk(t, refused);
  const { type, send, text, rereadAccount } = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await type("amount", "5000");
  await send(DOWN());
  choose(OTHER);
  await rereadAccount();
  await send(...UP());
  assert.deepEqual([asked.length, signed.length], [0, 0]);
  assert.match(text('[role="alert"]') ?? "", /Your wallet changed/);
});

// Astra, 2026-12-23: the wallet that connected was never compared, and the order went out in its name.
test("a wallet that connects as another one than the account's never signs", async (t) => {
  const { asked, signed, signers, connect, address } = orderDesk(t, refused);
  connect(OTHER);
  const other = signers.current()!;
  connect(null);
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers: { ...signers, connect: async () => { connect(address); return other; } } });
  await type("amount", "5000");
  await press("[data-trade]");
  assert.deepEqual([asked.length, signed.length], [0, 0]);
  assert.match(text('[role="alert"]') ?? "", /Your wallet changed/);
});

test("a DCA with a limit typed as a percent holds each trade to exactly that percent", async (t) => {
  const { asked, signers } = orderDesk(t, refused);
  const { type, press } = await openTicket(t, { tab: "DCA", side: "buy", signers, host: "rail" });
  // To a float, 10% above $1.37M is 1507000.0000000002, and a large trade would lose atoms to it.
  await act(async () => marketAt(1_370_000));
  await type("amount", "10000000");
  await press('[role="switch"][id$="-order-limit-on"]');
  await type('[aria-label^="Percent"]', "10");
  await press("[data-trade]");
  assert.deepEqual(asked.map((order) => order.strategy), [{ minPrice: "1061712010617120107n", maxPrice: `${2n ** 64n - 1n}n` }]);
});

test("a wallet switched while Aftermath builds the order is not asked to sign it", async (t) => {
  const { asked, signed, signers, connect } = orderDesk(t, async (path, body) => {
    connect(OTHER);
    return aftermathAnswer(path, body);
  });
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  const { type, press, text } = await openTicket(t, { tab: "DCA", side: "sell", signers });
  await type("amount", "5000");
  await press("[data-trade]");
  assert.deepEqual([asked.length, signed.length], [1, 0]);
  assert.match(text('[role="alert"]') ?? "", /Your wallet changed/);
});

test("a wallet that could not be read is asked for again from the button, then the order can go", async (t) => {
  const { asked, signers, choose } = orderDesk(t, refused);
  choose(null);
  const { type, press, text, settle } = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await settle();
  await type("amount", "5000");
  assert.equal(text("[data-trade]"), "Wallet didn’t load. Try again");
  choose(ME);
  await press("[data-trade]");
  await settle();
  assert.deepEqual([text("[data-trade]"), asked.length], ["Place limit sell", 0]);
  await press("[data-trade]");
  assert.equal(asked.length, 1);
});

for (const watched of [true, false]) test(`a no in the wallet is a cancel, not a failure, ${watched ? "on the ticket" : "in a toast once the ticket is gone"}`, async (t) => {
  const { signers, address } = orderDesk(t, refused);
  // The first order also asks for Aftermath's terms, so this no comes from the wallet itself.
  forgetCredential(address);
  let decline: () => void = () => {};
  const asking: SignerSource = { ...signers, current: () => ({ ...signers.current()!, signPersonalMessage: () => new Promise((_, reject) => { decline = () => reject(new Error("User rejected the request")); }) }) };
  const toasts: string[] = [];
  const tones: (string | undefined)[] = [];
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers: asking, toasts, tones });
  await type("amount", "5000");
  await press("[data-trade]");
  if (!watched) await act(async () => publishMarket(coin.coinType, null));
  await act(async () => decline());
  const said = "You declined in your wallet. Nothing was sent.";
  if (!watched) return assert.deepEqual([toasts, tones], [[said], ["neutral"]]);
  assert.deepEqual([text('[role="alert"]'), text('div > [role="status"]'), toasts], [null, said, []]);
  assert.equal(text("[data-trade]"), "Place limit sell", "and it can be pressed again");
});

test("a no to connecting the wallet is a cancel too", async (t) => {
  const { signers, connect } = orderDesk(t, refused);
  connect(null);
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers: { ...signers, connect: async () => { throw Object.assign(new Error("Rejected"), { code: 4001 }); } } });
  await type("amount", "5000");
  await press("[data-trade]");
  assert.deepEqual([text('[role="alert"]'), text('div > [role="status"]')], [null, "You declined in your wallet. Nothing was sent."]);
});

test("a server that answers in a wallet's words is a failure, not a cancel", async (t) => {
  const { signers } = orderDesk(t, () => Promise.reject(new Error("Request cancelled")));
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await type("amount", "5000");
  await press("[data-trade]");
  assert.equal(text('[role="alert"]'), "The order could not be placed. Nothing was sent. Try again.");
});

for (const watched of [true, false]) test(`a wallet that never connects is told ${watched ? "on the ticket" : "in a toast once the ticket is gone"}`, async (t) => {
  const { signers } = orderDesk(t, refused);
  let cancel: () => void = () => {};
  const toasts: string[] = [];
  const waiting: SignerSource = { ...signers, current: () => null, connect: () => new Promise((_, reject) => { cancel = () => reject(new Error("closed")); }) };
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers: waiting, toasts });
  await type("amount", "5000");
  await press("[data-trade]");
  if (!watched) await act(async () => publishMarket(coin.coinType, null));
  await act(async () => cancel());
  const said = "Your wallet is not ready. Try again.";
  assert.deepEqual([text('[role="alert"]'), toasts], watched ? [said, []] : [null, [said]]);
});

for (const host of ["swap", "rail"] as const) test(`an order being placed keeps its tab and side, and its failure is told there: ${host}`, async (t) => {
  let answer: (reply: Response) => void = () => {};
  const toasts: string[] = [];
  const { asked, signers } = orderDesk(t, () => new Promise((resolve) => { answer = resolve; }));
  const { type, press, text, choose, tabOf, shown, field, ticket } = await openTicket(t, { tab: "Limit", side: "sell", signers, toasts, host });
  const off = () => ["buy", "sell", "Market", "Limit", "DCA"].filter((tab) => tabOf(tab).getAttribute("aria-disabled") === "true");
  await type("amount", "5000");
  await press("[data-trade]");
  assert.equal(text("[data-trade]"), "Placing order…");
  assert.deepEqual(off(), ["buy", "Market", "DCA"], "what cannot be pressed says so");
  for (const tab of ["DCA", "buy", "Market"]) await choose(tab);
  // The live price drops out and comes back: the same ticket, still placing.
  await act(async () => publishMarket(coin.coinType, null));
  assert.equal(shown(), ticket);
  await act(async () => marketAt(1_700_000));
  assert.ok(ticket.isConnected, "the ticket was never replaced");
  await press("[data-trade]");
  assert.equal(asked.length, 1, "one press, one order");
  await act(async () => answer(await refused()));
  assert.match(text('[role="alert"]') ?? "", /Nothing was sent/);
  assert.equal(field("amount").value, "5000");
  assert.deepEqual(toasts, [], "told once, on the ticket");
  assert.deepEqual(off(), []);
  await choose("buy");
  assert.match(shown()!.textContent!, /Buy when market cap falls to/, "the tabs are free again");
  await choose("DCA");
  assert.equal(shown()!.getAttribute("data-order-mode"), "dca");
});

for (const host of ["swap", "rail"] as const) test(`a price that drops out keeps the ticket and what was typed, and nothing is sent until it is back: ${host}`, async (t) => {
  const { asked, signers } = orderDesk(t, refused);
  const { type, press, text, field, shown, ticket } = await openTicket(t, { tab: "DCA", side: "sell", signers, host });
  await type("amount", "500000");
  await type("count", "7");
  await act(async () => pauseMarket(coin.coinType));
  assert.equal(shown(), ticket, "the same ticket");
  assert.deepEqual([field("amount").value, field("count").value], ["500000", "7"]);
  assert.equal(text("[data-trade]"), "Waiting for the price");
  await press("[data-trade]");
  assert.equal(asked.length, 0);
  await act(async () => marketAt(1_600_000));
  assert.equal(shown(), ticket);
  await press("[data-trade]");
  assert.equal(asked.length, 1, "the same price, back, takes the order");
});

for (const host of ["swap", "rail"] as const) test(`a failure whose ticket went with the live price is told in a toast: ${host}`, async (t) => {
  let answer: (reply: Response) => void = () => {};
  const toasts: string[] = [];
  const { signers } = orderDesk(t, () => new Promise((resolve) => { answer = resolve; }));
  const { type, press, shown } = await openTicket(t, { tab: "Limit", side: "sell", signers, toasts, host });
  await type("amount", "5000");
  await press("[data-trade]");
  await act(async () => publishMarket(coin.coinType, null));
  await act(async () => answer(await refused()));
  assert.equal(shown(), null);
  assert.deepEqual(toasts, ["The order could not be placed. Nothing was sent. Try again."]);
});

test("an order whose failure nobody is there to read is told in a toast", async (t) => {
  let answer: (reply: Response) => void = () => {};
  const toasts: string[] = [];
  const { signers } = orderDesk(t, () => new Promise((resolve) => { answer = resolve; }));
  const { type, press, close } = await openTicket(t, { tab: "Limit", side: "sell", signers, toasts });
  await type("amount", "5000");
  await press("[data-trade]");
  await close();
  await act(async () => answer(await refused()));
  assert.deepEqual(toasts, ["The order could not be placed. Nothing was sent. Try again."]);
});

/** One price asked, for 10 SUI. */
const TEN_SUI = [["10000000000n", normalizeStructTag(sui.coinType)]];

/** What a wallet holds, in atoms: of the coin a buy is priced in, of SUI, and of the traded coin (none unless a test says). */
type Funds = Readonly<{ address: string; usd: string; sui: string; traded?: string }>;
/** None of the coin the order is in, so a buy starts on SUI and swaps it first. */
const inSui = (address: string): Funds => ({ address, usd: "0", sui: "400000000000" });

/** The wallet in use, as `wallet` says it is at each read. `down`: its balance cannot be read. */
function suiWallet(t: test.TestContext, wallet: () => Funds, balance: Readonly<{ down: boolean; reads?: number }>) {
  const answer = globalThis.fetch;
  const held = (coin: typeof usd, atoms: string) => ({ coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, atoms, usd_price: String(coin.price), value_usd: null, icon_url: null, presale: null });
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    const { address, ...atoms } = wallet();
    const asked = new URL(path, "https://blast.test").searchParams.get("balance_coin");
    if (asked !== null && balance.down) return new Response("{}", { status: 500 });
    if (asked !== null) {
      const type = normalizeStructTag(asked);
      const known = new Map([[usd.coinType, atoms.usd], [sui.coinType, atoms.sui], [coin.coinType, atoms.traded]].map(([each, amount]) => [normalizeStructTag(each!), amount]));
      return Response.json({ address, coin_type: type, atoms: known.get(type) ?? "0", as_of_ms: Date.now() });
    }
    if (!path.includes("/me/wallet") || path.includes("identity=1")) return answer(url, init);
    const coins = [held(usd, atoms.usd), held(sui, atoms.sui)];
    return Response.json({ address, signer: "wallet", fee: "wallet", coins, as_of_ms: 1, listing: { page: 1, total: 2, page_size: 20, value_usd: null, extra_coins: coins } });
  });
}

// Astra, 2026-12-23: the address stayed on screen but nothing signed for it, so each press only said "not ready".
test("a wallet whose later read failed is asked for again from the button", async (t) => {
  let account: string | null = ME;
  accountWallet(t, () => account);
  const { type, press, text, settle, rereadAccount } = await openTicket(t, { tab: "Limit", side: "sell", coinPage: true });
  await settle();
  await type("amount", "5000");
  account = null;
  await rereadAccount();
  assert.equal(text("[data-trade]"), "Wallet didn’t load. Try again");
  account = ME;
  await press("[data-trade]");
  await settle();
  assert.equal(text("[data-trade]"), "Place limit sell");
});

test("a balance that could not be read is read again from the button, then the order can go", async (t) => {
  const { asked, address, signers } = orderDesk(t, refused);
  const balance = { down: true };
  suiWallet(t, () => inSui(address), balance);
  const { type, press, text, settle } = await openTicket(t, { tab: "Limit", side: "buy", signers, host: "rail", quote: 0n });
  await settle();
  for (const amount of ["0.1", "10"]) {
    await type("amount", amount);
    assert.equal(text("[data-trade]"), BALANCE_FAILED, `${amount}: nothing about the amount is sure without it`);
  }
  balance.down = false;
  await press("[data-trade]");
  await settle();
  assert.equal(text("[data-trade]"), "Place limit buy");
  assert.equal(asked.length, 0, "reading again never places the order");
});

// Seen on dev.blast.fun, 2026-12-23: Market sold from 24,894 NOGAS while Limit and DCA said "Balance 0". A coin that trades in a pool
// (graduated, or from outside) opens on a list that has read no balance, so it named the coin with none; a coin on its curve reads its own.
const KINDS = [["graduated coin", { host: "swap", listed: 0n }], ["coin from outside", { host: "swap", listed: 0n, outside: true }], ["coin on its curve", { host: "rail" }]] as const;
for (const tab of ["Limit", "DCA"] as const) for (const side of ["sell", "buy"] as const) for (const [kind, page] of KINDS) {
  test(`${tab} ${side} of a ${kind} spends from the wallet's own balance`, async (t) => {
    const { address, signers } = orderDesk(t, refused);
    const [spent, holds] = side === "sell" ? [coin, "24,894"] : [usd, "310"];
    suiWallet(t, () => ({ address, usd: String(310n * 10n ** BigInt(usd.decimals)), traded: String(24_894n * 10n ** BigInt(coin.decimals)), sui: "0" }), { down: false });
    const { ticket, press, field, settle } = await openTicket(t, { tab, side, signers, ...page });
    await settle();
    assert.match(ticket.textContent!, new RegExp(`Balance\\s*${holds}\\s*${spent.symbol}`));
    const max = [...ticket.querySelectorAll("button")].find((button) => button.textContent === "Max")!;
    max.id = "max";
    await press("#max");
    assert.equal(field("amount").value, holds);
  });
}

for (const [kind, page] of KINDS) {
  test(`with no ${kind} to sell every share is off, on every tab, and the percents can still be set`, async (t) => {
    const { address, signers } = orderDesk(t, refused);
    suiWallet(t, () => ({ address, usd: "0", traded: "0", sui: "0" }), { down: false });
    const { choose, settle } = await openTicket(t, { tab: "Limit", side: "sell", signers, ...page });
    // On a curve, Market reads its own session: `TradeRail.test.tsx`.
    for (const tab of page.host === "rail" ? ["Limit", "DCA"] : ["Limit", "DCA", "Market"]) {
      await choose(tab);
      await settle();
      const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
      const enabled = (words: string) => buttons.filter((button) => button.textContent === words).map((button) => !button.disabled);
      assert.deepEqual([enabled("25%"), enabled("Max"), enabled("Edit")], [[false], [false], [true]], tab);
    }
  });
}

test("a list that names the coin with nothing is never shown as an empty balance", async (t) => {
  const { address, signers } = orderDesk(t, refused);
  const balance = { down: true };
  suiWallet(t, () => ({ address, usd: "0", traded: "1", sui: "0" }), balance);
  const { ticket, settle } = await openTicket(t, { tab: "Limit", side: "sell", signers, listed: 0n });
  await settle();
  assert.doesNotMatch(ticket.textContent!, /Balance/, "nothing is known, so nothing is said");
});

// Seen by the release's test on 24 Dec 2026: "You need 0.08 SUI for gas" with 140 SUI in the wallet, so nobody could place a sell on a graduated coin.
const SELLS = [
  ["a limit", { tab: "Limit" }, "Place limit sell", "You need 0.08\u00a0SUI for gas"],
  ["a limit with a stop loss", { tab: "Limit", stop: true }, "Place limit sell", "You need 0.08\u00a0SUI for gas"],
  ["a DCA", { tab: "DCA" }, "Start DCA sell", "You need 0.28\u00a0SUI for gas"],
] as const;
for (const [kind, { tab, ...order }, places, lacks] of SELLS) for (const [what, atoms, says] of [["enough", "140000000000", places], ["too little", "10000000", lacks], ["an unread amount of", null, places]] as const) {
  test(`${kind} to sell on a pool in SUI goes by what the wallet holds: ${what} SUI`, async (t) => {
    const { address, signers } = orderDesk(t, refused);
    suiWallet(t, () => ({ address, usd: "0", traded: "5000000000000", sui: atoms ?? "0" }), { down: atoms === null });
    const { type, press, text, settle } = await openTicket(t, { tab, side: "sell", signers, listed: 0n, suiPool: true });
    await settle();
    if ("stop" in order) await press('[role="switch"]');
    await type("amount", "5000");
    assert.equal(text("[data-trade]"), says);
  });
}

for (const [holds, atoms, pays, says] of [["SUI", "140000000000", "SUI", "Place limit buy"], ["no SUI", "0", "USDC", "You need 0.02\u00a0SUI for gas"]] as const) {
  test(`a buy on a pool in SUI by a wallet with USDC and ${holds} opens on ${pays}`, async (t) => {
    const { address, signers } = orderDesk(t, refused);
    suiWallet(t, () => ({ address, usd: "310000000", sui: atoms }), { down: false });
    const { ticket, type, text, settle } = await openTicket(t, { tab: "Limit", side: "buy", signers, listed: 0n, suiPool: true });
    await settle();
    assert.match(ticket.querySelector(PAY_COIN)?.getAttribute("aria-label") ?? "", new RegExp(`^Pay with ${pays}\\b`));
    await type("amount", "10");
    assert.equal(text("[data-trade]"), says);
  });
}

/**
 * A coin page's own Buy, open for a wallet that holds `usdc` and `atoms` of SUI; the balances it asked for come back
 * with it. `pressBuy` is the page's bottom Buy button.
 */
async function openBuy(t: test.TestContext, held: Readonly<{ usdc: string; atoms: string }>, traded = coin) {
  let now = { address: ME, ...held };
  suiWallet(t, () => ({ address: now.address, usd: now.usdc, traded: "0", sui: now.atoms }), { down: false });
  const asked: string[] = [];
  const answer = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
    if (String(url).includes("balance_coin=")) asked.push(String(url));
    return answer(url, init);
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = createTestQueryClient();
  let request: TradeSideRequest | null = null;
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  const show = async () => {
    await act(async () => root.render(withQueryClient(client, <SocialViewerProvider signedIn callsign="pilot" getAccessToken={async () => "token"}><CoinTradeRequest value={request}>
    <CoinSheet first={{ kind: "trade", key: usd.key, out: traded.key, focus: traded.key }} session={1} inline open
      wallet={{ status: "ready", address: now.address, fee: "wallet", coins: [usd, sui] }} extraCoins={[traded]}
      trading={{ signedIn: true, walletAddress: now.address, onSignIn: () => undefined, listCoins: async () => [],
        requestQuote: async () => ({ status: "error" }), trade: async () => assert.fail("opening the ticket trades nothing") }}
      onClose={() => undefined} onCopy={() => undefined} onRetry={() => undefined} onWithdraw={async () => false} />
  </CoinTradeRequest></SocialViewerProvider>)));
    // USDC is read first, and SUI only once there is none.
    await act(async () => settleQueries(client));
    await act(async () => settleQueries(client));
  };
  await show();
  return {
    container, asked,
    switchTo: (wallet: typeof now) => { now = wallet; return show(); },
    pressBuy: () => { request = { side: "buy" }; return show(); },
  };
}

// Seen on the dev site on 24 Dec 2026: Market opened on USDC with 0 beside a wallet full of SUI.
for (const [holds, usdc, atoms, pays] of [["SUI only", "0", "140000000000", "SUI"], ["USDC and SUI", "310000000", "140000000000", "USDC"], ["neither", "0", "0", "USDC"]] as const) {
  test(`a coin page's Buy opens on what the wallet can pay with: ${holds}`, async (t) => {
    const { container } = await openBuy(t, { usdc, atoms });
    assert.ok(container.querySelector(`[aria-label="Change sell token (${pays})"]`), container.textContent!);
  });
}

// Fable, 2026-12-24: the first wallet's SUI counted as the trader's own choice, so the next wallet opened on a coin it had none of.
test("another wallet of the account starts Buy on what that wallet holds", async (t) => {
  const { container, switchTo } = await openBuy(t, { usdc: "0", atoms: "140000000000" });
  await switchTo({ address: OTHER, usdc: "310000000", atoms: "0" });
  assert.ok(container.querySelector('[aria-label="Change sell token (USDC)"]'), container.textContent!);
});

test("an amount typed for one wallet keeps its coin when the account moves to another", async (t) => {
  const { container, switchTo } = await openBuy(t, { usdc: "0", atoms: "140000000000" });
  const amount = container.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(amount, "5");
    amount.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await switchTo({ address: OTHER, usdc: "310000000", atoms: "0" });
  assert.equal(container.querySelector<HTMLInputElement>("input")!.value, "5");
  assert.ok(container.querySelector('[aria-label="Change sell token (SUI)"]'), "5 SUI never turns into 5 USDC");
});

test("Buy pressed over the coin picker goes back to the wallet's own coin, and the next wallet still chooses its own", async (t) => {
  const { container, pressBuy, switchTo } = await openBuy(t, { usdc: "0", atoms: "140000000000" });
  await act(async () => container.querySelector<HTMLElement>('[aria-label="Change sell token (SUI)"]')!.click());
  assert.ok(container.querySelector('[aria-label="Search coins"]'), "the picker is open");
  await pressBuy();
  assert.ok(container.querySelector('[aria-label="Change sell token (SUI)"]'), container.textContent!);
  await switchTo({ address: OTHER, usdc: "310000000", atoms: "0" });
  assert.ok(container.querySelector('[aria-label="Change sell token (USDC)"]'), container.textContent!);
});

test("a presale's ticket picks its own coin: the coin page's opening choice asks for no balance there", async (t) => {
  const { asked } = await openBuy(t, { usdc: "0", atoms: "140000000000" }, { ...coin, presale: { ...coin.presale!, inPresale: true, trading: false } });
  assert.deepEqual(asked, []);
});

test("a DCA says what its network fee is and what comes back", async (t) => {
  const { row, type } = await openTicket(t, { tab: "DCA", side: "buy" });
  await type("amount", "100");
  assert.deepEqual([row("Network fee"), row("Refundable gas")].map((each) => each?.replace(/\u00a0/g, " ")), ["≈ 0.03 SUI", "≈ 0.25 SUI"]);
});

test("a buy is never refused for a SUI balance nobody could read", async (t) => {
  const { address, signers } = orderDesk(t, refused);
  suiWallet(t, () => ({ address, usd: "0", sui: "0" }), { down: true });
  const { type, text, settle } = await openTicket(t, { tab: "Limit", side: "buy", signers, listed: 0n, suiPool: true });
  await settle();
  await type("amount", "10");
  assert.equal(text("[data-trade]"), "Place limit buy");
});

test("a press on the $5 minimum fills it in and sends nothing; the next one places exactly that", async (t) => {
  const { asked, signers } = orderDesk(t, refused);
  const { type, send, text, field } = await openTicket(t, { tab: "Limit", side: "buy", signers, host: "rail" });
  await type("amount", "1");
  assert.equal(text("[data-trade]"), `Use 5.05\u00a0${usd.symbol} ($5 minimum)`);
  await send(DOWN(), ...UP());
  assert.deepEqual([asked.length, field("amount").value, text("[data-trade]")], [0, "5.05", "Place limit buy"]);
  // A second later: the second tap of a double tap is not a new decision.
  const later = [DOWN(), ...UP()];
  for (const event of later) Object.defineProperty(event, "timeStamp", { value: event.timeStamp + 1_000 });
  await send(...later);
  assert.deepEqual(asked.map((order) => order.allocateCoinAmount), ["5050000n"]);
});

/** A coin in the open picker's list. */
const option = (symbol: string) => waitFor(() => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((row) => row.querySelector("b")?.textContent === symbol), `the picker lists ${symbol}`);

type Connect = ReturnType<typeof orderDesk>["connect"];
type OnSwapped = (connect: Connect, decline: () => void) => void;

/** An order paid with 10 SUI in a coin priced in dollars: the swap is quoted to bring `brings` and lands, then `orderSent` is asked for the order. */
async function routed(t: test.TestContext, tab: "Limit" | "DCA", brings: string | Promise<string>, onSwapped: OnSwapped, orderSent: (order: Uint8Array) => unknown, press = (ticket: Awaited<ReturnType<typeof openTicket>>) => ticket.press("[data-trade]"), whileOpen?: (signature: number, connect: Connect, bytes: Uint8Array) => unknown) {
  const toasts: string[] = [];
  const tones: (string | undefined)[] = [];
  const subs: (string | undefined)[] = [];
  const quoted: [atoms: string, coinType: string][] = [];
  const { asked, signed, address, connect, decline, choose, signers, during, tryOrder } = orderDesk(t, aftermathAnswer);
  if (whileOpen) during((signature, bytes) => whileOpen(signature, connect, bytes));
  const swapKind = toBase64(await new Transaction().build({ onlyTransactionKind: true }));
  let wallet = inSui(address);
  suiWallet(t, () => wallet, { down: false });
  const answer = globalThis.fetch;
  let listReads = 0;
  let readsWhenSent = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("router/trade-route")) {
      const { coinInAmount, coinInType } = JSON.parse(String(init!.body));
      quoted.push([coinInAmount, coinInType]);
      return Response.json({ coinOut: { amount: await brings } });
    }
    if (path.includes("router/v1/transactions/trade")) return Response.json({ txKind: swapKind });
    // The list of balances, which only a change of balances reads again; one coin's own is also read as the ticket turns to it.
    if (path.includes("/me/wallet") && !path.includes("identity=1") && !path.includes("balance_coin=")) listReads += 1;
    return answer(url, init);
  });
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) {
    return builtOffline(this, signed.length + 1);
  });
  const balanceChanges = [{ coinType: sui.coinType, address, amount: "-10005000000" }, { coinType: usd.coinType, address, amount: "39000000" }];
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", async ({ transaction }: Sending) => (signed.length ? tryOrder(transaction) : { $kind: "Transaction", Transaction: { balanceChanges } }));
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => {
    readsWhenSent = listReads;
    if (signed.length > 1) return orderSent(transaction);
    onSwapped(connect, decline);
    return { $kind: "Transaction", Transaction: { digest: digestOf(transaction), balanceChanges } };
  });
  const view = await openTicket(t, { tab, side: "buy", signers, toasts, tones, subs, host: "rail", quote: 0n });
  await view.settle();
  await view.type("amount", "10");
  assert.match(view.ticket.textContent!, new RegExp(`Swap first.*SUI.*${usd.symbol}`), "the swap is named before the press");
  await press(view);
  await view.settle();
  const switchTo = async (next: Funds) => {
    wallet = next;
    choose(next.address);
    connect(next.address);
    await view.rereadAccount();
  };
  return { asked, signed, quoted, toasts, tones, subs, switchTo, view, notice: view.text('div > [role="status"]') ?? "", alert: view.text('[role="alert"]') ?? "", rereadSince: () => listReads > readsWhenSent };
}

/** The swap lands: what is left of the ticket whatever came of the DCA after it. */
async function routedDca(t: test.TestContext, onSwapped: OnSwapped, orderSent: () => unknown) {
  const { view, rereadSince, ...found } = await routed(t, "DCA", "39000000n", onSwapped, orderSent);
  assert.equal(view.field("amount").value, "", "the SUI is spent, so nothing asks to spend it again");
  assert.ok(rereadSince(), "the balances moved, so they are read again");
  return found;
}

test("a swap that would bring under $5 is not signed, and the button offers the amount its own price asks for", async (t) => {
  const { signed, alert, view } = await routed(t, "Limit", "4900000n", () => assert.fail("no swap"), () => assert.fail("no order"));
  assert.equal(signed.length, 0);
  assert.match(alert, /too little for this order. Nothing was sent/);
  // 10 SUI brings at least 4.851, so $5 takes 10.31, and half a percent more for the next quote.
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]")], ["10", "Use 10.4\u00a0SUI ($5 minimum)"]);
  await view.press("[data-trade]");
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]")], ["10.4", "Place limit buy"]);
});

// Astra, 2026-12-23: once refused, 10 SUI could never be asked for again, though the route had improved since.
test("a refused swap is held against that amount only until the trader changes it", async (t) => {
  const { view } = await routed(t, "Limit", "4900000n", () => assert.fail("no swap"), () => assert.fail("no order"));
  await view.press("[data-trade]");
  assert.equal(view.text('[role="alert"]'), null, "its failure is not about the new amount");
  await view.type("amount", "10");
  assert.equal(view.text("[data-trade]"), "Place limit buy", "a new press asks for a new price");
});

// Astra, 2026-12-23: 25% was picked while the button was held, so 10 SUI was asked for with 99.98 SUI on the ticket.
test("the ticket goes back to the amount its press ordered, whatever was picked while the button was down", async (t) => {
  const { quoted, signed, view, alert } = await routed(t, "Limit", "4900000n", () => assert.fail("no swap"), () => assert.fail("no order"), async (ticket) => {
    await ticket.send(DOWN());
    await act(async () => [...ticket.ticket.querySelectorAll("button")].find((button) => button.textContent === "25%")!.click());
    assert.equal(ticket.field("amount").value, "99.98");
    await ticket.send(...UP());
  });
  assert.deepEqual([quoted, signed.length], [TEN_SUI, 0]);
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]")], ["10", "Use 10.4\u00a0SUI ($5 minimum)"]);
  assert.match(alert, /too little for this order. Nothing was sent/);
});

// Astra, 2026-12-23: the next wallet had the order's own coin, and was held to the last one's swap.
test("a refused swap is never held against another wallet", async (t) => {
  const { view, switchTo } = await routed(t, "Limit", "4900000n", () => assert.fail("no swap"), () => assert.fail("no order"));
  await switchTo({ address: OTHER, usd: "100000000", sui: "1000000000" });
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]"), view.text('[role="alert"]')], ["10", "Place limit buy", null], `it pays 10 ${usd.symbol} of its own, with SUI for the gas`);
  await switchTo(inSui(ME));
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]"), view.text('[role="alert"]')], ["10", `Not enough ${usd.symbol}`, null], `nor against the same wallet once the 10 are ${usd.symbol}`);
});

// Astra, 2026-12-23: opened while the button was held, it still changed the coin while the wallet was asked for SUI.
test("a coin picker left open closes as the wallet is asked, and picks nothing on its way", async (t) => {
  // The picker's closing motion runs until something ends it.
  recordAnimations();
  const pressClosing = () => act(async () => [...document.querySelectorAll<HTMLElement>('[aria-label="Quick choices"] button')].find((button) => button.textContent === usd.symbol)!.click());
  const { promise: brings, resolve: answer } = Promise.withResolvers<string>();
  const { quoted, signed, view } = await routed(t, "Limit", brings, () => assert.fail("no swap"), () => assert.fail("no order"), async (ticket) => {
    await ticket.send(DOWN());
    await ticket.press(PAY_COIN);
    await option(usd.symbol);
    await ticket.send(...UP());
    assert.equal(ticket.field(PAY_COIN).getAttribute("aria-expanded"), "false");
    await pressClosing();
    answer("4900000n");
  });
  await pressClosing();
  assert.deepEqual([quoted, signed.length], [TEN_SUI, 0]);
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]")], ["10", "Use 10.4\u00a0SUI ($5 minimum)"]);
});

test("a refused swap is never held against another wallet that pays the same amount of the same coin", async (t) => {
  const { view, alert, switchTo } = await routed(t, "Limit", "4900000n", () => assert.fail("no swap"), () => assert.fail("no order"), async (ticket) => {
    // A coin that was picked is kept from one wallet to the next.
    await ticket.press(PAY_COIN);
    const picked = await option(sui.symbol);
    await act(async () => picked.click());
    await ticket.type("amount", "10");
    await ticket.press("[data-trade]");
  });
  assert.match(alert, /too little for this order/);
  await switchTo(inSui(OTHER));
  assert.match(view.ticket.textContent!, /Swap first/, "it still pays in SUI");
  assert.deepEqual([view.field("amount").value, view.text("[data-trade]"), view.text('[role="alert"]')], ["10", "Place limit buy", null]);
});

test("a swap that landed before its order's answer was lost claims nothing is left over", async (t) => {
  const { asked, signed, toasts, alert } = await routedDca(t, () => {}, () => { throw new Error("network"); });
  assert.deepEqual([asked[0]?.allocateCoinAmount, signed.length], ["39000000n", 2], "what the swap brought went into the order");
  assert.match(alert, /may have been placed. Check Your orders/);
  assert.deepEqual(toasts, [], "the coin may be in the order, so nothing says it is in the wallet");
});

for (const [what, now, says] of [["switched", OTHER, /Your wallet changed/], ["gone", null, /Your wallet is not ready/]] as const) test(`a wallet ${what} between the swap and its order is never asked to place it`, async (t) => {
  const { asked, signed, toasts, alert } = await routedDca(t, (connect) => connect(now), () => assert.fail("no order"));
  assert.deepEqual([asked.length, signed.length], [0, 1]);
  assert.match(alert, says);
  assert.deepEqual(toasts, ["Order not placed"]);
});

test("a no to the order after its swap landed is a cancel, and says what the swap left in the wallet", async (t) => {
  const { signed, toasts, tones, alert, notice } = await routedDca(t, (_connect, decline) => decline(), () => assert.fail("no order"));
  assert.deepEqual([signed.length, alert, notice], [1, "", "The swap went through. You declined the order."]);
  assert.deepEqual([toasts, tones], [["Order not placed"], ["neutral"]]);
});

/** A limit, with a stop loss on a sell, or a DCA with a market cap to stay within, pressed while the page says $1.6M. */
async function pressedAt(t: test.TestContext, tab: "Limit" | "DCA", cap: number | null, set?: (ticket: Awaited<ReturnType<typeof openTicket>>) => Promise<void>, side: "buy" | "sell" = "sell") {
  const { signed, signers, chainAt } = orderDesk(t, aftermathAnswer);
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => ({ $kind: "Transaction", Transaction: { digest: digestOf(transaction) } }));
  const ticket = await openTicket(t, { tab, side, signers });
  await ticket.type("amount", side === "sell" ? "5000" : "20");
  if (tab === "DCA") await ticket.press('[role="switch"][id$="-order-limit-on"]');
  else if (side === "sell") await ticket.press('[role="switch"][id$="-order-stop-on"]');
  await set?.(ticket);
  chainAt(cap);
  await ticket.press("[data-trade]");
  await ticket.settle();
  return { signed: signed.length, alert: ticket.text('[role="alert"]'), button: ticket.text("[data-trade]"), amount: ticket.field("amount").value };
}

// 26 Dec 2026: the page held an old price, so a stop loss 10% down was signed 10% under that one.
for (const tab of ["Limit", "DCA"] as const) for (const side of ["buy", "sell"] as const) test(`an order is not signed at a price the coin has left: ${tab} ${side}`, async (t) => {
  const { signed, alert, amount } = await pressedAt(t, tab, 1_280_000, undefined, side);
  assert.deepEqual([signed, amount], [0, side === "sell" ? "5000" : "20"]);
  assert.equal(alert, "Market cap is now $1.28M, not $1.6M. Check the order, then try again.");
});

// Astra, 26 Dec 2026: Aftermath takes a while to build an order, and the price fell while it did.
test("a price that moves while the order is built stops it before the wallet is asked", async (t) => {
  const { signed, signers } = orderDesk(t, async (path, body) => { onChain = 1_280_000; return aftermathAnswer(path, body); });
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  const ticket = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await ticket.type("amount", "5000");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.equal(signed.length, 0);
  assert.match(ticket.text('[role="alert"]') ?? "", /^Market cap is now/);
});

/** The amount in a request with a 9 in front. */
const nineTimes = (body: string) => body.replace(/"allocateCoinAmount":"(\d+)n"/, '"allocateCoinAmount":"9$1n"');
const anotherCoin = (body: string) => body.replace(/"buyCoinType":"[^"]+"/, '"buyCoinType":"0x6::coin::COIN"');
for (const tab of ["Limit", "DCA"] as const) for (const [part, built, tried] of [
  ["(coins)", anotherCoin, orderTried],
  ["(amount)", String, (path: string, body: string, bytes: Uint8Array) => orderTried(path, nineTimes(body), bytes)],
  ["would fail on chain", String, () => ({ $kind: "FailedTransaction", FailedTransaction: {} })],
] as const) test(`a ${tab} order that is not the one asked for is not signed, and says so: ${part}`, async (t) => {
  let sent: [path: string, body: string] = ["", ""];
  const { asked, signed, signers } = orderDesk(t, (path, body) => { sent = [path, body]; return aftermathAnswer(path, built(body)); });
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", async ({ transaction }: Sending) => tried(...sent, transaction));
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  const ticket = await openTicket(t, { tab, side: "sell", signers });
  await ticket.type("amount", "5000");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.deepEqual([asked.length, signed.length], [1, 0]);
  const alert = ticket.text('[role="alert"]') ?? "";
  assert.ok(alert.includes(part) && alert.endsWith("so it was not signed."), alert);
  assert.equal(ticket.field("amount").value, "5000", "the amount stays for another try");
});

for (const [what, signature, presses] of [["that cannot be read", "not*base64", 1], ["whose order comes with someone else's key", toBase64(Uint8Array.of(0, 1)), 2]] as const) test(`a saved signature of the terms ${what} is asked for again, and the order goes`, async (t) => {
  let orders = 0;
  const { signed, signers } = orderDesk(t, async (path, body) => {
    orders += 1;
    return aftermathAnswer(path, body, orders < presses ? { key: new Uint8Array(33).fill(1, 1) } : {});
  });
  globalThis.localStorage.setItem(`blast.aftermath-credential.${ME}`, JSON.stringify({ bytes: "terms", signature }));
  let terms = 0;
  const asking: SignerSource = { ...signers, current: () => ({ ...signers.current()!, signPersonalMessage: async () => { terms += 1; return toBase64(Uint8Array.of(5, 0)); } }) };
  const answer = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => (/user-data/.test(String(url)) ? Response.json(true) : answer(url, init)));
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => ({ $kind: "Transaction", Transaction: { digest: digestOf(transaction) } }));
  const ticket = await openTicket(t, { tab: "Limit", side: "sell", signers: asking });
  await ticket.type("amount", "5000");
  for (let press = 0; press < presses; press += 1) {
    await ticket.press("[data-trade]");
    await ticket.settle();
  }
  assert.deepEqual([terms, signed.length, ticket.text('[role="alert"]')], [1, 1, null]);
});

const signingOther = `0x${"c".repeat(64)}`;
/** Ways the bytes to sign, or the trial of them, differ from what was checked; each leaves the rest as asked. */
for (const [what, changed, tried, says] of [
  ["a node changes the order while it is built", (transaction: Transaction) => { transaction.splitCoins(transaction.gas, [1n]); transaction.transferObjects([transaction.gas], signingOther); }, null, /\(TransferObjects\)/],
  ["a node has someone else send it", (transaction: Transaction) => transaction.setSender(signingOther), null, /\(sender\)/],
  ["a node has someone else pay for it", (transaction: Transaction) => transaction.setGasOwner(signingOther), null, /\(sender\)/],
  ["Sui tries other bytes", null, { bcs: new Uint8Array([1]) }, /^Sui did not try this exact order/],
  ["Sui's digest is another transaction's", null, { effects: { transactionDigest: "other", gasUsed: { computationCost: "1000000", storageCost: "5000000", storageRebate: "3000000" } } }, /^Sui did not try this exact order/],
  ["Sui pays the trial with a coin of its own", null, { gasPaymentMocked: true }, /^Sui did not try this exact order/],
] as const) test(`an order is not signed when ${what}`, async (t) => {
  let sent: [path: string, body: string] = ["", ""];
  const { signed, signers } = orderDesk(t, (path, body) => { sent = [path, body]; return aftermathAnswer(path, body); });
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { changed?.(this); return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", async ({ transaction }: Sending) => {
    const answer = orderTried(...sent, transaction);
    return tried && !("gasPaymentMocked" in tried) ? { ...answer, Transaction: { ...answer.Transaction, ...tried } } : { ...answer, ...tried };
  });
  const ticket = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await ticket.type("amount", "5000");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.equal(signed.length, 0);
  assert.match(ticket.text('[role="alert"]') ?? "", says);
  assert.equal(ticket.field("amount").value, "5000");
});

for (const tab of ["Limit", "DCA"] as const) test(`the ${tab} order Sui tried is the one signed and sent, byte for byte`, async (t) => {
  const { signed, signers } = orderDesk(t, aftermathAnswer);
  const tries: Uint8Array[] = [];
  const sent: Uint8Array[] = [];
  const answer = GrpcCoreClient.prototype.simulateTransaction;
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", function (this: GrpcCoreClient, options: Sending) { tries.push(options.transaction); return answer.call(this, options); });
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => { sent.push(transaction); return { $kind: "Transaction", Transaction: { digest: digestOf(transaction) } }; });
  const ticket = await openTicket(t, { tab, side: "sell", signers });
  await ticket.type("amount", "5000");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.deepEqual([tries.length, signed.length, sent.length], [1, 1, 1]);
  assert.deepEqual([signed[0], sent[0]], [tries[0], tries[0]]);
  const { commands } = Transaction.from(sent[0]!).getData();
  assert.ok(commands.some(({ MoveCall: call }) => call?.module === "order"), "the order is in it");
});

/** The same transaction with a bigger network fee, as a wallet may write one. */
const dearer = (bytes: Uint8Array) => TransactionDataBuilder.fromBytes(bytes).build({ overrides: { gasData: { budget: "999000000" } } });

for (const tab of ["Limit", "DCA"] as const) test(`a ${tab} order is not sent when the wallet signs other bytes`, async (t) => {
  const { signed, signers, during } = orderDesk(t, aftermathAnswer);
  during((_signature, bytes) => dearer(bytes));
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  const sends = t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async () => assert.fail("nothing is sent"));
  const ticket = await openTicket(t, { tab, side: "sell", signers });
  await ticket.type("amount", "5000");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.deepEqual([signed.length, sends.mock.callCount(), leftOpen(PLACE).length], [1, 0, 0]);
  assert.equal(ticket.text('[role="alert"]'), "The wallet signed a different transaction. The order was not sent.");
  assert.equal(ticket.field("amount").value, "5000", "the amount stays for another try");
});

test("an order Sui never tries is given up after 30 seconds, and the ticket is free again", async (t) => {
  const { signed, signers } = orderDesk(t, aftermathAnswer);
  t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", () => new Promise(() => {}));
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  const ticket = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await ticket.type("amount", "5000");
  const wait = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (run: () => void, after?: number) => wait(run, after === 30_000 ? 50 : after));
  await ticket.press("[data-trade]");
  await waitFor(() => ticket.text('[role="alert"]') !== null, "the ticket says so");
  assert.equal(ticket.text('[role="alert"]'), "It took too long. Nothing was sent. Try again.");
  assert.deepEqual([signed.length, ticket.text("[data-trade]"), ticket.field("amount").value], [0, "Place limit sell", "5000"]);
});

// Astra, 26 Dec 2026: a page that stays at its old price would refuse every try.
test("after a stop the ticket works from Sui's price, so the next press goes through while the page still says the old one", async (t) => {
  const { asked, signed, signers, chainAt } = orderDesk(t, aftermathAnswer);
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => ({ $kind: "Transaction", Transaction: { digest: digestOf(transaction) } }));
  const ticket = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await ticket.type("amount", "5000");
  chainAt(1_280_000);
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.equal(signed.length, 0);
  // The page's dollar rate ticks and its price does not: the old price must not come back with it.
  const { cap, quote } = page;
  await act(async () => publishMarket(coin.coinType, { observed: 2, poolKey: `cetus:${POOL}`, cap: cap * 1.001, quotePerToken: cap / 800_000_000, quoteUsd: quote.price! * 1.001, quote }));
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.equal(signed.length, 1);
  const [before, after] = asked.map(({ outputToInputExchangeRate }) => Number(outputToInputExchangeRate));
  assert.ok(Math.abs(after! / before! - 0.8) < 1e-6, "the target follows the price Sui gave");
});

test("an order is not signed when Sui does not say the price, and can be pressed again", async (t) => {
  const { signed, alert, button } = await pressedAt(t, "Limit", null);
  assert.deepEqual([signed, alert, button], [0, "Couldn’t check the price. Try again.", "Place limit sell"]);
});

test("an ordinary move since the page's last price does not stop an order", async (t) => {
  assert.deepEqual(await pressedAt(t, "Limit", 1_570_000), { signed: 1, alert: null, button: "Enter an amount", amount: "" });
});

test("a stop loss the price has already passed is not signed, however small the move", async (t) => {
  const { signed, alert } = await pressedAt(t, "Limit", 1_570_000, (ticket) => ticket.type("stop", "1580000"));
  assert.equal(signed, 0);
  assert.match(alert ?? "", /^Market cap is now \$1.57M, not \$1.6M/);
});

test("a DCA without a market cap signs no price, so it never asks for one", async (t) => {
  const { signed } = await pressedAt(t, "DCA", null, (ticket) => ticket.press('[role="switch"][id$="-order-limit-on"]'));
  assert.equal(signed, 1);
});

test("a swap is not sent for an order whose price is old", async (t) => {
  const { signed, toasts, alert } = await routed(t, "Limit", "39000000n", () => assert.fail("no swap"), () => assert.fail("no order"), async (ticket) => {
    onChain = 1_280_000;
    await ticket.press("[data-trade]");
  });
  assert.deepEqual([signed.length, toasts], [0, []]);
  assert.match(alert, /^Market cap is now/);
});

for (const [what, cap, words] of [["moves", 1_280_000, /^Market cap is now/], ["cannot be read", null, /^Couldn’t check the price/]] as const) test(`a price that ${what} once the swap has landed stops the order, and says what the swap left in the wallet`, async (t) => {
  const { signed, toasts, alert } = await routed(t, "Limit", "39000000n", () => { onChain = cap; }, () => assert.fail("no order"));
  assert.deepEqual([signed.length, toasts], [1, ["Order not placed"]]);
  assert.match(alert, words);
});

test("another wallet is chosen for one DCA, and never carried into the next", async (t) => {
  const friend = `0x${"ab".repeat(32)}`;
  const toasts: string[] = [];
  const { asked, signed, signers, address } = orderDesk(t, aftermathAnswer);
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  let sent = 0;
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => {
    sent += 1;
    // The second one's answer is lost on the way.
    if (sent === 2) throw new Error("network");
    return { $kind: "Transaction", Transaction: { digest: digestOf(transaction) } };
  });
  const { type, press, text, field, ticket } = await openTicket(t, { tab: "DCA", side: "sell", signers, toasts });
  await type("amount", "5000");
  await press('[role="switch"][id$="-order-recipient-on"]');
  await type("recipient", friend);
  await press("[data-trade]");
  assert.deepEqual([asked[0]!.customRecipient, asked[0]!.delayTimeMs, signed.length], [friend, 0, 1]);
  assert.deepEqual(toasts, ["DCA sell started"]);
  assert.equal(field("recipient"), null, "the other wallet is gone from the form");
  assert.doesNotMatch(ticket.textContent!, new RegExp(friend));
  await type("amount", "4000");
  await press("[data-trade]");
  assert.equal(asked[1]!.customRecipient, undefined, `the next one pays ${address}`);
  assert.match(text('[role="alert"]') ?? "", /may have been placed. Check Your orders/);
  assert.equal(field("amount").value, "", "an order that may be on chain is never one press from a second");
  assert.deepEqual(toasts, ["DCA sell started"], "nothing claims it failed");
});

/** The signed-in order action's text inside the sheet's dock, and anywhere on the ticket. */
async function orderAction(t: test.TestContext, phone: boolean, tab: "Limit" | "DCA", side: "buy" | "sell") {
  const { text, close } = await openTicket(t, { tab, side, phone });
  const found = { docked: text(".dock > * [data-trade]"), shown: text("[data-trade]") };
  await close();
  return found;
}

// On a pooled coin the order button scrolled away while Market's stayed on the sheet's edge.
for (const tab of ["Limit", "DCA"] as const) for (const side of ["buy", "sell"] as const) {
  test(`${tab} ${side} docks its action on a phone, as Market does; desktop never docks`, async (t) => {
    const phone = await orderAction(t, true, tab, side);
    assert.equal(phone.shown, "Enter an amount", "the docked action says what is missing");
    assert.equal(phone.docked, phone.shown);
    const desktop = await orderAction(t, false, tab, side);
    assert.equal(desktop.shown, phone.shown);
    assert.equal(desktop.docked, null);
  });
}

test("Limit and back forgets that the last buy was asked about: a curve asks again", async (t) => {
  let submitted = 0;
  const state = { phase: "editing" as const, input: { launchId: "0x1", direction: "buy" as const, amount: "10", slippageBps: 100n }, attempt: 0, notice: null };
  const controllers = { ...railControllers, buy: { ...railControllers.buy, getState: () => state as never, submit: () => { submitted += 1; } } };
  const { choose, container } = await openTicket(t, { tab: "Limit", side: "buy", host: "rail", market: { controllers, lastTrade: { side: "buy", now: "unsure", digests: ["one"] } } });
  const button = () => container.querySelector<HTMLButtonElement>("[data-trade]")!;
  const press = () => act(async () => button().click());
  await choose("Market");
  await press();
  assert.equal(button().textContent, "You may buy twice. Confirm buy");
  await choose("Limit");
  await choose("Market");
  assert.doesNotMatch(button().textContent!, /twice/);
  await press();
  assert.equal(submitted, 0);
  await press();
  assert.equal(submitted, 1);
});

test("a market estimate behind Limit is not kept fresh, and is asked again on the way back", async (t) => {
  let quoted = 0;
  const { choose, container, settle } = await openTicket(t, { tab: "Limit", side: "buy", market: { amount: "10", quoted: () => { quoted += 1; } } });
  await choose("Market");
  await waitFor(() => container.querySelector("[data-trade]")!.getAttribute("aria-disabled") !== "true", "the estimate", 5_000);
  await choose("Limit");
  await settle();
  const before = quoted;
  const now = Date.now;
  t.mock.method(Date, "now", () => now() + 61_000);
  await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); await new Promise((resolve) => setImmediate(resolve)); });
  await settle();
  assert.equal(quoted, before, "nobody sees that price");
  await choose("Market");
  await waitFor(() => quoted === before + 1, "a new estimate", 5_000);
});

test("Limit and back takes back the network fee a pool trade asked about", async (t) => {
  const asks: TradeAsk[] = [];
  const { choose, container, settle } = await openTicket(t, { tab: "Limit", side: "buy", market: { amount: "10", trade: async (ask) => { asks.push(ask); return { status: "fee_required", feeMist: "2350349" }; } } });
  const button = () => container.querySelector<HTMLButtonElement>("[data-trade]")!;
  const press = async () => {
    await waitFor(() => button().getAttribute("aria-disabled") !== "true", "Buy", 5_000);
    await act(async () => button().click());
    await settle();
  };
  await choose("Market");
  await press();
  await waitFor(() => /Press again to pay/.test(container.textContent!), "the question", 5_000);
  await choose("Limit");
  await choose("Market");
  assert.doesNotMatch(container.textContent!, /Press again to pay|Up to 0\.0028/);
  await press();
  await waitFor(() => asks.length === 2, "the next press", 5_000);
  assert.deepEqual(asks.map(({ maxFeeMist }) => maxFeeMist), [null, null]);
  await press();
  await waitFor(() => asks.length === 3, "the yes", 5_000);
  assert.equal(asks[2]!.maxFeeMist, "2820419");
});

test("the order type stays while a Market trade is being signed or sent, and is free again after it", async (t) => {
  const answer = Promise.withResolvers<{ status: "failed"; code: string; message: string }>();
  let sent = 0;
  const { choose, container, settle, shown } = await openTicket(t, { tab: "Limit", side: "buy", market: { amount: "10", trade: () => { sent += 1; return answer.promise; } } });
  const button = () => container.querySelector<HTMLButtonElement>("[data-trade]")!;
  await choose("Market");
  await waitFor(() => button().getAttribute("aria-disabled") !== "true", "Buy", 5_000);
  await act(async () => button().click());
  await waitFor(() => sent === 1, "the trade on its way", 5_000);
  await choose("Limit");
  assert.ok(shown() === null, "no order beside a trade that is not out yet");
  await act(async () => answer.resolve({ status: "failed", code: "rejected", message: "No trade was made." }));
  await settle();
  await choose("Limit");
  assert.ok(shown() !== null);
});

test("the order type also stays while the other side's curve trade is being signed or sent", async (t) => {
  let phase = "signing";
  const listeners = new Set<() => void>();
  const buying = { phase, input: { amount: "10", slippageBps: 100n }, attempt: 1 };
  let state: object = buying;
  const controllers = { ...railControllers, buy: { ...railControllers.buy, getState: () => state as never, subscribe: ((listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); }) as never } };
  const { choose, shown } = await openTicket(t, { tab: "Limit", side: "sell", host: "rail", market: { controllers } });
  assert.ok(shown() === null, "a buy is signed, and no order goes beside it");
  phase = "editing";
  await act(async () => { state = { ...railControllers.sell.getState() }; for (const listener of listeners) listener(); });
  await choose("Limit");
  assert.ok(shown() !== null, `free again once it is ${phase}`);
});

// Astra, 2026-12-30: a wallet that answered late went on with an order the trader had closed.
test("an order whose ticket was closed while its swap was priced asks the wallet for nothing", async (t) => {
  const { promise: brings, resolve: answer } = Promise.withResolvers<string>();
  const { signed, toasts } = await routed(t, "Limit", brings, () => assert.fail("no swap"), () => assert.fail("no order"), async (ticket) => {
    await ticket.press("[data-trade]");
    await ticket.close();
    answer("39000000n");
  });
  await waitFor(() => toasts.length > 0, "the news", 5_000);
  assert.deepEqual([signed.length, toasts], [0, ["The order was closed. Nothing was sent."]]);
});

test("an order whose ticket was closed while its swap was sent is not placed, and says what the swap left in the wallet", async (t) => {
  let close = async () => {};
  const { signed, toasts, tones } = await routed(t, "Limit", "39000000n", () => { void close(); }, () => assert.fail("no order"), async (ticket) => {
    close = ticket.close;
    await ticket.press("[data-trade]");
  });
  await waitFor(() => toasts.length > 0, "the news", 5_000);
  assert.deepEqual([signed.length, toasts, tones], [1, ["Order not placed"], ["neutral"]]);
});

/**
 * Every way the two steps of an order paid with another coin can end: the swap, then the order. The record of each is
 * made right before it goes out, so one that was signed and not sent has none.
 */
type TwoSteps = Readonly<{ whileOpen?: (signature: number, does: Readonly<{ close: () => Promise<void>; connect: Connect; bytes: Uint8Array }>) => unknown; swap?: "lost"; order?: "lost" | "failed" | "never" }>;
/** The ticket goes and comes back, as its sheet does on a phone: it is the same one, with the same amounts. */
async function reopened() {
  await act(async () => publishMarket(coin.coinType, null));
  await act(async () => marketAt(page.cap, page.quote));
}
const LOST = () => { throw new Error("network"); };
const TWO_STEPS: readonly (readonly [what: string, sent: number, records: number, says: RegExp, does: TwoSteps])[] = [
  ["the ticket closes once the swap is signed", 0, 0, /^The order was closed. Nothing was sent.$/, { whileOpen: (signature, { close }) => signature === 1 && close() }],
  ["the ticket closes and opens again while the swap is signed", 0, 0, /^The order was closed. Nothing was sent.$/, { whileOpen: (signature) => signature === 1 && reopened() }],
  ["the wallet changes once the swap is signed", 0, 0, /^Your wallet changed/, { whileOpen: (signature, { connect }) => signature === 1 && connect(OTHER) }],
  ["another tab buys the coin once the swap is signed", 0, 1, /^Nothing was sent. Your last buy may still go through/, { whileOpen: (signature) => signature === 1 && lostTrade("buy", 40_000) }],
  ["the wallet signs another swap", 0, 0, /^The wallet signed a different transaction. Nothing was sent.$/, { whileOpen: (signature, { bytes }) => signature === 1 && dearer(bytes) }],
  ["the wallet signs another order", 1, 0, /^The wallet signed a different transaction. The order was not sent.$/, { whileOpen: (signature, { bytes }) => signature === 2 && dearer(bytes) }],
  ["the swap's answer is lost", 1, 1, /^The swap was sent but not confirmed/, { swap: "lost" }],
  ["the ticket closes once the order is signed", 1, 0, /^Order not placed$/, { whileOpen: (signature, { close }) => signature === 2 && close() }],
  ["the wallet changes once the order is signed", 1, 0, /^Your wallet changed/, { whileOpen: (signature, { connect }) => signature === 2 && connect(OTHER) }],
  ["another tab buys the coin once the order is signed", 1, 1, /^The swap went through. The order was not sent. Your last buy may still go through/, { whileOpen: (signature) => signature === 2 && lostTrade("buy", 40_000) }],
  ["the order's answer is lost", 2, 1, /^The order may have been placed/, { order: "lost" }],
  ["the order fails on Sui", 2, 0, /^The order transaction failed on chain. Only its network fee was spent.$/, { order: "failed" }],
  ["both land", 2, 0, /^Limit buy placed$/, {}],
];

for (const [what, sent, records, says, { whileOpen, swap, order }] of TWO_STEPS) test(`an order in two steps, ${what}: ${sent} sent, ${records} still open`, async (t) => {
  t.mock.method(GrpcCoreClient.prototype, "getTransaction", async () => { throw new TypeError("Failed to fetch"); });
  let close = async () => {};
  let went = 0;
  const { toasts, view } = await routed(t, "Limit", "39000000n", () => { went += 1; if (swap) LOST(); }, (sentOrder) => {
    went += 1;
    if (order === "lost") LOST();
    const answer = { digest: digestOf(sentOrder) };
    return order === "failed" ? { $kind: "FailedTransaction", FailedTransaction: answer } : { $kind: "Transaction", Transaction: answer };
  }, async (ticket) => {
    close = ticket.close;
    await ticket.press("[data-trade]");
    await ticket.settle();
  }, (signature, connect, bytes) => whileOpen?.(signature, { close, connect, bytes }));
  const said = () => [view.text('[role="alert"]') ?? "", view.text('div > [role="status"]') ?? "", ...toasts];
  // Another trade that may still land gets a moment to settle first.
  await act(async () => { await waitFor(() => said().some((words) => says.test(words)), String(says), 5_000).catch(() => undefined); });
  assert.ok(said().some((words) => says.test(words)), `${says} among ${JSON.stringify(said())}`);
  assert.deepEqual([went, leftOpen(PLACE).length], [sent, records]);
});

test("an order Sui never tries after its swap landed is the one thing that was not sent", async (t) => {
  const wait = globalThis.setTimeout;
  const { signed, alert, toasts, tones, subs } = await routed(t, "Limit", "39000000n", () => {
    t.mock.method(GrpcCoreClient.prototype, "simulateTransaction", () => new Promise(() => {}));
    t.mock.method(globalThis, "setTimeout", (run: () => void, after?: number) => wait(run, after === 30_000 ? 50 : after));
  }, () => assert.fail("no order"), async (ticket) => {
    await ticket.press("[data-trade]");
    await waitFor(() => ticket.text('[role="alert"]') !== null, "the ticket says so");
  });
  assert.deepEqual([signed.length, toasts, tones, subs], [1, ["Order not placed"], ["error"], [`The swap brought 39\u00a0${usd.symbol}.`]]);
  assert.equal(alert, "The swap went through. It took too long. The order was not sent. Try again.");
});

// Astra, 2026-12-31: the news of an order that went through broke, and the ticket said that nothing was sent.
for (const [what, breaks] of [["its toast", (title: string) => title === "Limit buy placed"], ["every toast", () => true]] as const) test(`an order that went through never says that nothing was sent, though ${what} breaks`, async (t) => {
  const { signed, signers } = orderDesk(t, aftermathAnswer);
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async ({ transaction }: Sending) => ({ $kind: "Transaction", Transaction: { digest: digestOf(transaction) } }));
  const toasts: string[] = [];
  toasts.push = (...titles) => { if (titles.some(breaks)) throw new Error("no toast"); return titles.length; };
  const ticket = await openTicket(t, { tab: "Limit", side: "buy", signers, toasts });
  await ticket.type("amount", "20");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.deepEqual([signed.length, ticket.text('[role="alert"]'), ticket.field("amount").value, ticket.tabOf("DCA").getAttribute("aria-disabled")], [1, null, "", "false"]);
});

for (const again of [false, true]) test(`the first order never asks for the terms once its ticket was closed${again ? " and opened again" : ""} while the wallet connected`, async (t) => {
  const { signers, signed, address } = orderDesk(t, async () => assert.fail("no order is asked for"));
  forgetCredential(address);
  const { promise: connected, resolve } = Promise.withResolvers<LaunchpadSigner>();
  let there: LaunchpadSigner | null = null;
  const wallet: SignerSource = { ...signers, current: () => there, connect: () => connected };
  const toasts: string[] = [];
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers: wallet, toasts });
  await type("amount", "5000");
  await press("[data-trade]");
  if (again) await reopened();
  else await act(async () => publishMarket(coin.coinType, null));
  await act(async () => resolve(there = { ...signers.current()!, signPersonalMessage: async () => assert.fail("the wallet was asked") }));
  const said = "The order was closed. Nothing was sent.";
  await act(async () => { await waitFor(() => [text('div > [role="status"]'), ...toasts].includes(said), said, 5_000); });
  assert.equal(signed.length, 0);
});

/** An order whose answer was lost, seen by the ticket `ago` milliseconds after it went out. */
function lostTrade(side: "buy" | "sell", ago: number, digest = "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA") {
  keepOpenTrade(PLACE, { digest, side, sponsored: false }, Date.now() - ago);
  leaveOpenTrade(digest);
}

for (const [tab, side, verb] of [["Limit", "buy", "Place limit buy"], ["DCA", "buy", "Start DCA"], ["Limit", "sell", "Place limit sell"], ["DCA", "sell", "Start DCA sell"]] as const) {
  test(`while the last trade may still go through, the first press of ${tab} ${side} only asks, and a change takes the yes back`, async (t) => {
    t.mock.method(GrpcCoreClient.prototype, "getTransaction", async () => { throw new TypeError("Failed to fetch"); });
    const { asked, signers } = orderDesk(t, refused);
    lostTrade(side, 40_000);
    const { type, press, text } = await openTicket(t, { tab, side, signers });
    await type("amount", side === "buy" ? "90" : "5000");
    await act(async () => { await waitFor(() => text("[data-trade]") === verb, "the ticket does not wait for ever", 5_000); });
    assert.match(text('div > [role="status"]') ?? "", new RegExp(`Your last ${side} may still go through`));
    await press("[data-trade]");
    assert.deepEqual([asked.length, text("[data-trade]")], [0, `You may ${side} twice. Confirm ${side}`]);
    await type("amount", side === "buy" ? "91" : "5001");
    assert.equal(text("[data-trade]"), verb, "another order is another question");
    await press("[data-trade]");
    assert.equal(asked.length, 0);
    await press("[data-trade]");
    assert.equal(asked.length, 1, "nobody is locked out");
  });
}

test("a buy that may still go through asks nothing of a sell order", async (t) => {
  t.mock.method(GrpcCoreClient.prototype, "getTransaction", async () => { throw new TypeError("Failed to fetch"); });
  const { asked, signers } = orderDesk(t, refused);
  lostTrade("buy", 40_000);
  const { type, press, text } = await openTicket(t, { tab: "Limit", side: "sell", signers });
  await type("amount", "5000");
  await act(async () => { await waitFor(() => text("[data-trade]") === "Place limit sell", "the ticket", 5_000); });
  await press("[data-trade]");
  assert.equal(asked.length, 1);
});

test("an order whose answer was lost is kept past its ticket, so the next form of the coin asks first", async (t) => {
  let landed = false;
  t.mock.method(GrpcCoreClient.prototype, "getTransaction", async ({ digest }: { digest: string }) => {
    if (!landed) throw new TypeError("Failed to fetch");
    return { $kind: "Transaction", Transaction: { digest, checkpoint: "100", effects: { status: { success: true }, transactionDigest: digest } } } as never;
  });
  const { signed, signers } = orderDesk(t, aftermathAnswer);
  t.mock.method(Transaction.prototype, "build", function (this: Transaction) { return builtOffline(this); });
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async () => { throw new Error("network"); });
  const ticket = await openTicket(t, { tab: "Limit", side: "buy", signers });
  await ticket.type("amount", "20");
  await ticket.press("[data-trade]");
  await ticket.settle();
  assert.equal(signed.length, 1);
  assert.match(ticket.text('[role="alert"]') ?? "", /may have been placed/);
  assert.equal(ticket.text("[data-trade]"), "Checking your last buy");
  assert.deepEqual(leftOpen(PLACE).map(({ side, lastEpoch }) => [side, lastEpoch]), [["buy", null]], "and that no time ends it");
  landed = true;
  await act(async () => { await waitFor(() => leftOpen(PLACE).length === 0, "Sui says it landed", 8_000); });
  assert.notEqual(ticket.text("[data-trade]"), "Checking your last buy");
});

test("an order that reached Sui, placed or failed, leaves no question behind", async (t) => {
  await pressedAt(t, "Limit", 1_600_000);
  assert.deepEqual(leftOpen(PLACE), []);
  assert.equal(Object.keys(window.localStorage).filter((name) => name.startsWith("blast:open-trade") && window.localStorage.getItem(name) !== "[]").length, 0);
});
