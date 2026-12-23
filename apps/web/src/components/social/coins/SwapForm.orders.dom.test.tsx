import assert from "node:assert/strict";
import test from "node:test";

import { GrpcCoreClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, toBase64 } from "@mysten/sui/utils";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { DEFAULT_SWAP_MODE, FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import type { SignerSource } from "#web/components/launchpad/transaction/controller.ts";
import type { LaunchpadSigner } from "#web/components/launchpad/transaction/signer.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { LaunchpadSignerProvider, LaunchpadSignerSourceProvider } = await import("#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx");
const { forgetCredential, ORDER_CALLS, saveCredential } = await import("#web/components/launchpad/trade/orders/aftermath-orders.ts");
const { publishMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { typedAmount } = await import("#web/components/social/trade/trade-ticket.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");
const { TradeRail } = await import("#web/components/launchpad/trade/TradeRail.tsx");
const { SwapForm } = await import("./SwapForm");

const usd = FIXTURE_COINS[0]!;
const coin = FIXTURE_COINS[2]!;

/** The coin at `cap`: 800M coins, so its price moves with it. */
const marketAt = (cap: number) => publishMarket(coin.coinType, { observed: 1, cap, quotePerToken: cap / 800_000_000, quoteUsd: 1, quote: usd });

type Ticket = Readonly<{ tab: "Limit" | "DCA"; side: "buy" | "sell"; phone?: boolean; signers?: SignerSource; toasts?: string[]; host?: "swap" | "rail"; quote?: bigint }>;

/** A Market side that stands still: these tests are about the tickets beside it. */
function stillController(direction: "buy" | "sell") {
  const state = { phase: "editing" as const, input: { launchId: "0x1", direction, amount: "", slippageBps: 100n }, attempt: 0, notice: null };
  return { getState: () => state, subscribe: () => () => {}, onInvalidate: () => () => {}, edit() {}, submit() {}, chooseSigner() {}, cancel() {}, approve() {}, recheck() {}, acknowledge() {} };
}
const railControllers = { buy: stillController("buy"), sell: stillController("sell") };
const railAsset = { coinType: coin.coinType, symbol: coin.symbol, decimals: coin.decimals, quote: { coinType: usd.coinType, symbol: usd.symbol, decimals: usd.decimals, iconUrl: null } };
const PLENTY = 10n ** 18n;

/** The coin page's own rail, the ticket's other host. */
function Rail({ first, quote }: Readonly<{ first: "buy" | "sell"; quote: bigint }>) {
  const [direction, setDirection] = useState(first);
  return <TradeRail session={{ controllers: railControllers, direction, setDirection, balances: { quote, meme: PLENTY }, refresh() {} }} asset={railAsset}
    ready reading={false} problem={null} estimate={() => null} receipt={() => null} />;
}

/** The real ticket on a coin worth $1.6M, open on `tab`, with what a person can do to it. */
async function openTicket(t: test.TestContext, { tab, side, phone = false, signers, toasts = [], host = "swap", quote = PLENTY }: Ticket) {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: phone && query.includes("760px") }));
  marketAt(1_600_000);
  const container = document.createElement("div");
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
  const [inCoin, outCoin] = side === "buy" ? [usd, coin] : [coin, usd];
  const form = host === "rail" ? <Rail first={side} quote={quote} /> : <SwapForm active persistent focus={coin.key} inCoin={inCoin} outCoin={outCoin} field={typedAmount("", inCoin.decimals)} onField={() => undefined}
    detail={false} onDetail={() => undefined} onFlip={() => undefined} onPick={() => undefined} hidden={false} walletFee="sponsored"
    trading={{ signedIn: true, onSignIn: () => undefined, listCoins: async () => [],
      requestQuote: async (body) => ({ status: "ok", body: fixtureQuote(body, FIXTURE_COINS, DEFAULT_SWAP_MODE, Date.now()), httpStatus: 200 }),
      trade: async () => assert.fail("an order must never trade at market") }} />;
  await act(async () => root.render(withQueryClient(client, <ToastRoute show={(title) => toasts.push(title)}><SocialViewerProvider signedIn getAccessToken={async () => null}>{signers
    ? <LaunchpadSignerSourceProvider source={signers}>{form}</LaunchpadSignerSourceProvider>
    : <LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>{form}</LaunchpadSignerProvider>}</SocialViewerProvider></ToastRoute>)));
  const choose = (name: string) => act(async () => container.querySelector<HTMLElement>(`[role="tab"]:is([aria-label^="${name}"], [id$="-tab-${name}"])`)!.click());
  await choose(tab);
  const ticket = container.querySelector<HTMLElement>("[data-order-mode]")!;
  const field = (name: string) => ticket.querySelector<HTMLInputElement>(name.startsWith("[") ? name : `[id$="-order-${name}"]`)!;
  return {
    ticket,
    field,
    close,
    choose,
    /** Until every read has its answer, failed ones included. */
    settle: () => act(async () => settleQueries(client)),
    text: (selector: string) => ticket.querySelector(selector)?.textContent ?? null,
    type: (name: string, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(name), value);
      field(name).dispatchEvent(new window.Event("input", { bubbles: true }));
    }),
    press: (selector: string) => act(async () => ticket.querySelector<HTMLElement>(selector)!.click()),
  };
}

const PERCENT = '[aria-label^="Percent"]';

test("a limit's market cap and percent write each other, and a percent follows the live cap", async (t) => {
  const { field, type, ticket } = await openTicket(t, { tab: "Limit", side: "buy" });
  assert.deepEqual([field("target").value, field(PERCENT).value], ["1,200,000", "25"]);
  await type("target", "800000");
  assert.equal(field(PERCENT).value, "50");
  assert.match(ticket.textContent!, /if market cap drops 50%, from \$1\.6M to \$800K/);
  await type(PERCENT, "12.5");
  assert.match(ticket.textContent!, /drops 12\.5%/, "what was typed, never rounded");
  await type("target", "1599900");
  assert.match(ticket.textContent!, /drops 0\.0062%, from \$1,600,000 to \$1,599,900/, "two caps never read the same");
  await type(PERCENT, "10");
  assert.equal(field("target").value, "1,440,000");
  await act(async () => marketAt(2_000_000));
  assert.deepEqual([field("target").value, field(PERCENT).value], ["1,800,000", "10"]);
});

test("a DCA says what it will do in its own figures", async (t) => {
  const { type, press, ticket } = await openTicket(t, { tab: "DCA", side: "buy" });
  assert.match(ticket.textContent!, new RegExp(`Spend ${usd.symbol} every hour 5 buys of ${coin.symbol}, first now, last in 4 hours`));
  await type("amount", "10");
  await type("every", "2");
  assert.match(ticket.textContent!, new RegExp(`Spend 2 ?${usd.symbol} every 2 hours 5 buys of ${coin.symbol}, first now, last in 8 hours`));
  await press('[aria-controls$="-order-options"]');
  await press('[role="switch"][aria-labelledby$="-order-limit-label"]');
  await press('[aria-controls$="-order-options"]');
  assert.match(ticket.textContent!, /Up to 5 buys .* only below \$3\.2M market cap/, "a limit makes the buys a most, with the options closed too");
  assert.match(ticket.textContent!, /More options: market cap limit/);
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
});

test("a DCA to another wallet names it in full, with the options open or closed", async (t) => {
  const { type, press, ticket } = await openTicket(t, { tab: "DCA", side: "buy" });
  const address = `0x${"ab".repeat(32)}`;
  await press('[aria-controls$="-order-options"]');
  await press('[role="switch"][aria-labelledby$="-order-recipient-label"]');
  await type("recipient", address);
  const line = [...ticket.querySelectorAll("p")].find((node) => node.textContent?.includes(address));
  assert.match(line?.textContent ?? "", /cannot be undone/);
  await press('[aria-controls$="-order-options"]');
  assert.equal(line!.isConnected && line!.closest("[inert]"), null, "closing the options never hides where the money goes");
});

/** A wallet that has signed Aftermath's terms, and what Aftermath is asked to create; `answer` is its reply. */
function orderDesk(t: test.TestContext, answer: (path: string) => Promise<Response>) {
  const address = `0x${"7".repeat(64)}`;
  saveCredential(address, { bytes: "terms", signature: "signed" });
  t.after(() => forgetCredential(address));
  const signed: Uint8Array[] = [];
  const signer: LaunchpadSigner = { kind: "wallet", label: "Test", address, chain: "sui:mainnet", signTransaction: async (bytes) => {
    signed.push(bytes);
    return { bytes: toBase64(bytes), signature: "signature" };
  } };
  const asked: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("identity=1")) return Response.json({ address, signer: "wallet", fee: "wallet", coins: null, as_of_ms: 1 });
    if (!path.includes("/transactions/create-order")) return new Response("{}", { status: 500 });
    asked.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return answer(path);
  });
  return { asked, signed, address, signers: { kinds: ["wallet"], current: () => signer, connect: async () => signer } satisfies SignerSource };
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

// Astra, 2026-12-23: pressed at a $3.2M target, the cap moved before the release, and a $4M target was sent.
for (const [how, begin, end] of [
  ["finger", () => new window.PointerEvent("pointerdown", { bubbles: true, isPrimary: true, pointerId: 1 }), () => new window.PointerEvent("pointerup", { bubbles: true, isPrimary: true, pointerId: 1 })],
  ["Space", () => new window.KeyboardEvent("keydown", { bubbles: true, key: " " }), () => new window.KeyboardEvent("keyup", { bubbles: true, key: " " })],
] as const) {
  test(`the order placed with a ${how} is the one on screen when the press began`, async (t) => {
    const { asked, signers } = orderDesk(t, refused);
    const { type, ticket } = await openTicket(t, { tab: "Limit", side: "sell", signers });
    const button = () => ticket.querySelector<HTMLElement>("[data-trade]")!;
    await type("amount", "5000");
    await act(async () => { button().dispatchEvent(begin()); });
    await act(async () => marketAt(2_000_000));
    await act(async () => { button().dispatchEvent(end()); button().click(); });
    assert.equal(asked[0]?.outputToInputExchangeRate, 0.004);
    // The next press is a new one, at the cap the ticket shows now.
    await act(async () => button().click());
    assert.equal(asked.length, 2);
    assert.notEqual(asked[1]!.outputToInputExchangeRate, 0.004);
  });
}

for (const host of ["swap", "rail"] as const) test(`an order being placed keeps its tab and side, and its failure is told there: ${host}`, async (t) => {
  let answer: (reply: Response) => void = () => {};
  const toasts: string[] = [];
  const { asked, signers } = orderDesk(t, () => new Promise((resolve) => { answer = resolve; }));
  const { type, press, text, choose, field, ticket } = await openTicket(t, { tab: "Limit", side: "sell", signers, toasts, host });
  await type("amount", "5000");
  await press("[data-trade]");
  assert.equal(text("[data-trade]"), "Placing order…");
  for (const tab of ["DCA", "buy", "Market"]) await choose(tab);
  assert.ok(ticket.isConnected, "the ticket was never replaced");
  await press("[data-trade]");
  assert.equal(asked.length, 1, "one press, one order");
  await act(async () => answer(await refused()));
  assert.match(text('[role="alert"]') ?? "", /Nothing was sent/);
  assert.equal(field("amount").value, "5000");
  assert.deepEqual(toasts, [], "told once, on the ticket");
  await choose("DCA");
  assert.equal(ticket.isConnected, false, "the tabs are free again");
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

test("a balance that could not be read is read again from the button, then the order can go", async (t) => {
  const { asked, address, signers } = orderDesk(t, refused);
  const answer = globalThis.fetch;
  let down = true;
  const sui = FIXTURE_COINS[1]!;
  const held = (coin: typeof usd, atoms: string) => ({ coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, atoms, usd_price: String(coin.price), value_usd: null, icon_url: null, presale: null });
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.includes("balance_coin=")) return down ? new Response("{}", { status: 500 }) : Response.json({ address, coin_type: normalizeStructTag(sui.coinType), atoms: "400000000000", as_of_ms: Date.now() });
    if (!path.includes("/me/wallet") || path.includes("identity=1")) return answer(url, init);
    // No USDC, the coin the order is in, so the ticket starts on SUI and swaps it first.
    const coins = [held(usd, "0"), held(sui, "400000000000")];
    return Response.json({ address, signer: "wallet", fee: "wallet", coins, as_of_ms: 1, listing: { page: 1, total: 2, page_size: 20, value_usd: null, extra_coins: coins } });
  });
  const { type, press, text, settle } = await openTicket(t, { tab: "Limit", side: "buy", signers, host: "rail", quote: 0n });
  await settle();
  await type("amount", "10");
  assert.equal(text("[data-trade]"), "Read your balance again");
  down = false;
  await press("[data-trade]");
  assert.equal(text("[data-trade]"), "Place limit buy");
  assert.equal(asked.length, 0, "reading again never places the order");
});

/** The transaction Aftermath sends for a DCA: the one call Blast allows, paying `recipient`. */
async function dcaKind(recipient: string) {
  const transaction = new Transaction();
  transaction.moveCall({ target: ORDER_CALLS.dca[1]!, arguments: [...Array.from({ length: 6 }, () => transaction.pure.u64(1)), transaction.pure.address(recipient)] });
  return toBase64(await transaction.build({ onlyTransactionKind: true }));
}

test("another wallet is chosen for one DCA, and never carried into the next", async (t) => {
  const friend = `0x${"ab".repeat(32)}`;
  const toasts: string[] = [];
  const replies = [await dcaKind(friend), await dcaKind(`0x${"7".repeat(64)}`)];
  const { asked, signed, signers, address } = orderDesk(t, async () => Response.json({ txKind: replies.shift() }));
  t.mock.method(Transaction.prototype, "build", async () => new Uint8Array([1, 2, 3]));
  let sent = 0;
  t.mock.method(GrpcCoreClient.prototype, "executeTransaction", async () => {
    sent += 1;
    // The second one's answer is lost on the way.
    if (sent === 2) throw new Error("network");
    return { $kind: "Transaction", Transaction: { digest: "digest" } };
  });
  const { type, press, text, field, ticket } = await openTicket(t, { tab: "DCA", side: "sell", signers, toasts });
  await type("amount", "5000");
  await press('[aria-controls$="-order-options"]');
  await press('[role="switch"][aria-labelledby$="-order-recipient-label"]');
  await type("recipient", friend);
  await press("[data-trade]");
  assert.deepEqual([asked[0]!.customRecipient, asked[0]!.delayTimeMs, signed.length], [friend, 0, 1]);
  assert.deepEqual(toasts, ["DCA out started"]);
  assert.equal(field("recipient"), null, "the other wallet is gone from the form");
  assert.doesNotMatch(ticket.textContent!, new RegExp(friend));
  await type("amount", "4000");
  await press("[data-trade]");
  assert.equal(asked[1]!.customRecipient, undefined, `the next one pays ${address}`);
  assert.match(text('[role="alert"]') ?? "", /may have been placed. Check Your orders/);
  assert.equal(field("amount").value, "", "an order that may be on chain is never one press from a second");
  assert.deepEqual(toasts, ["DCA out started"], "nothing claims it failed");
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
