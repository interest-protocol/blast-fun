import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import { NO_PAYMENT } from "../../../../test/fixtures/launchpad/trade/no-payment.ts";
import { installTestDom, secondTap } from "../../../../test/fixtures/social/test-dom.ts";
import type { CurvePayment } from "./CurvePayment";
import type { LastTrade } from "./use-open-trade";

const { window: dom } = installTestDom();
Object.assign(globalThis, { InputEvent: dom.InputEvent });

/** The page's wallet; none for a page that knows no wallet. */
const page: { wallet: object | null } = { wallet: null };
Object.assign(globalThis, { railPressTest: page });
const walletUrl = `data:text/javascript,${encodeURIComponent("export const useCoinTradeWallet = () => globalThis.railPressTest.wallet;")}`;
registerHooks({ resolve(specifier, context, next) {
  if (/\/CoinTradeSignerProvider(?:\.tsx)?$/.test(specifier) && /\/trade\/TradeRail\.tsx$/.test(context.parentURL ?? "")) return { shortCircuit: true, url: walletUrl };
  return next(specifier, context);
} });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { CREATE_SUI_QUOTE_TYPE } = await import("@blast/core/modules/social/contracts/create.ts");
const { LaunchpadSignerProvider } = await import("../transaction/LaunchpadSignerProvider");
const { TradeRail } = await import("./TradeRail");
type Input = import("./curve-adapter").CurveTradeInput;
type State = import("../transaction/action-machine").ActionState<Input>;
type Side = "buy" | "sell";

const asset = { symbol: "TOAD", decimals: 6, quote: { coinType: CREATE_SUI_QUOTE_TYPE, decimals: 9, symbol: "SUI", iconUrl: null } };
const MINIMUM = 1_234_567n;
const SHORT = { quote: 1_000_000_000n, meme: 1_000_000n };
const FULL = { quote: 100_000_000_000n, meme: 100_000_000n };

const inputOf = (direction: Side): Input => ({ launchId: "0x1", direction, amount: "10", slippageBps: 100n });
const editing = (direction: Side) => ({ phase: "editing", input: inputOf(direction), attempt: 0, notice: null }) as State;

/** Every call the panel makes, in order; no call changes the trade by itself. */
async function panel(t: TestContext, direction: Side) {
  const calls: unknown[][] = [];
  const log = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const states = { buy: editing("buy"), sell: editing("sell") };
  const listeners = new Set<() => void>();
  const controller = (side: Side) => ({
    getState: () => states[side],
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    onInvalidate: () => () => {},
    edit: log("edit"), submit: log("submit"), chooseSigner: log("chooseSigner"), cancel: log("cancel"), approve: log("approve"), recheck: log("recheck"), acknowledge: log("acknowledge"),
  });
  const controllers = { buy: controller("buy"), sell: controller("sell") };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const inPage = (rail: ReactNode) => <AppRouterContext value={{} as never}><LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>{rail}</LaunchpadSignerProvider></AppRouterContext>;
  const show = (balances: typeof FULL, payment: Partial<CurvePayment> = {}, lastTrade: LastTrade | null = null, minimumAtomic = MINIMUM) => act(async () => root.render(inPage(
    <TradeRail asset={asset} ready reading={false} problem={null} payment={{ ...NO_PAYMENT, ...payment }}
      estimate={() => ({ receive: "1", minimum: "1", minimumAtomic })}
      session={{ controllers, direction, balances, lastTrade, setDirection: log("setDirection"), refresh: log("refresh"), rereadBalances: log("rereadBalances") }} />,
  )));
  const button = () => host.querySelector<HTMLButtonElement>("button[data-trade]")!;
  return {
    show, button, host,
    calls: () => calls.splice(0),
    set: (side: Side, state: State) => act(async () => { states[side] = state; for (const listener of listeners) listener(); }),
    press: () => act(async () => button().click()),
    secondTap: () => act(async () => secondTap(button())),
    /** Events of one moment: a browser clicks right after the finger or the key lifts. */
    send: (...events: [type: string, init: PointerEventInit & KeyboardEventInit][]) => act(async () => {
      for (const [type, init] of events) {
        const Event = type.startsWith("key") ? window.KeyboardEvent : window.PointerEvent;
        button().dispatchEvent(new Event(type, { bubbles: true, cancelable: true, isPrimary: true, ...init }));
      }
    }),
  };
}

/** The panel on a phone, with its keypad, and what a finger does to a key. */
async function phonePanel(t: TestContext, direction: Side, lastTrade: LastTrade | null = null) {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") }));
  const rail = await panel(t, direction);
  await rail.show(FULL, {}, lastTrade);
  const finger = (type: string, name: string, pointerId: number) => act(async () => {
    const key = [...rail.host.querySelectorAll("[data-keypad-keys] button")].find((one) => one.textContent === name)!;
    key.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId, isPrimary: pointerId === 1 }));
  });
  return { ...rail, finger };
}
const typed = (direction: Side, amount: string) => ({ ...editing(direction), input: { ...inputOf(direction), amount } }) as State;

// Astra, 2026-12-30: 1 SUI could become 10 while Buy was held, and the release sent it.
test("while a finger holds the button on a phone, the keys type nothing, and it sends the amount it was pressed on", async (t) => {
  for (const direction of ["buy", "sell"] as const) {
    const rail = await phonePanel(t, direction);
    await rail.send(["pointerdown", { pointerId: 1 }]);
    await rail.finger("pointerdown", "0", 2);
    await rail.finger("pointerup", "0", 2);
    assert.deepEqual(rail.calls(), [], "the amount stays");
    await rail.finger("pointerdown", "0", 2);
    await rail.send(["pointerup", { pointerId: 1 }], ["click", { pointerId: 1, detail: 1 }]);
    assert.deepEqual(rail.calls(), traded(direction));
    await rail.finger("pointerup", "0", 2);
    assert.deepEqual(rail.calls(), [], "nor does a key that was already down");
    await rail.finger("pointerdown", "0", 1);
    await rail.finger("pointerup", "0", 1);
    assert.deepEqual(rail.calls().map(([name]) => name), ["edit"], "they type again once it is let go");
  }
});

test("a press on a phone sends nothing once the amount is another one, however it changed", async (t) => {
  const rail = await phonePanel(t, "buy");
  await rail.send(["pointerdown", { pointerId: 1 }]);
  await rail.set("buy", typed("buy", "50"));
  await rail.send(["pointerup", { pointerId: 1 }], ["click", { pointerId: 1, detail: 1 }]);
  assert.deepEqual(rail.calls(), []);
});

// Astra, 2026-12-30: a lower minimum could slip in while Buy was held, and the release agreed to it.
test("a held button sends the price it was pressed at, and nothing once the slippage or the coin that pays is another", async (t) => {
  const lift = (rail: Awaited<ReturnType<typeof panel>>) => rail.send(["pointerup", { pointerId: 1 }], ["click", { pointerId: 1, detail: 1 }]);
  for (const direction of ["buy", "sell"] as const) for (const open of [panel, phonePanel]) {
    const rail = await open(t, direction);
    await rail.show(FULL);
    await rail.send(["pointerdown", { pointerId: 1 }]);
    await rail.show(FULL, {}, null, MINIMUM / 2n);
    await lift(rail);
    assert.deepEqual(rail.calls(), traded(direction), "the minimum that was on screen");
    await rail.send(["pointerdown", { pointerId: 1 }]);
    await rail.set(direction, { ...editing(direction), input: { ...inputOf(direction), slippageBps: 1_000n } } as State);
    await lift(rail);
    assert.deepEqual(rail.calls(), []);
  }
  const rail = await phonePanel(t, "buy");
  await rail.send(["pointerdown", { pointerId: 1 }]);
  await rail.show(FULL, { payAsset: { ...asset, quote: { ...asset.quote, coinType: "0x2::other::SUI" } } } as Partial<CurvePayment>);
  await lift(rail);
  assert.deepEqual(rail.calls(), [], "a coin of the same name");
});

test("a phone's button names what leaves the wallet to the last digit", async (t) => {
  const buy = await phonePanel(t, "buy");
  await buy.set("buy", typed("buy", "1.239"));
  assert.equal(buy.button().textContent, "Buy 1.239\u00a0SUI of TOAD");
  const sell = await phonePanel(t, "sell");
  await sell.set("sell", typed("sell", "23.456789"));
  assert.equal(sell.button().textContent, "Sell 23.456789 TOAD");
});

test("on a phone too, the first press after a buy with no known end only asks, and says why", async (t) => {
  for (const direction of ["buy", "sell"] as const) {
    const rail = await phonePanel(t, direction, { side: direction, now: "unsure" });
    const tap = () => rail.send(["pointerdown", { pointerId: 1 }], ["pointerup", { pointerId: 1 }], ["click", { pointerId: 1, detail: 1 }]);
    assert.match(rail.host.querySelector('[data-trade-panel="pay"] [role="status"]')!.textContent!, new RegExp(`Your last ${direction} may still go through`), "it stands under the amount");
    await tap();
    assert.deepEqual(rail.calls(), []);
    assert.equal(rail.button().textContent, `You may ${direction} twice. Confirm ${direction}`);
    await tap();
    assert.deepEqual(rail.calls(), traded(direction));
  }
});

const traded = (direction: Side, maxFeeMist?: bigint, beside?: readonly string[]) => [["edit", { ...inputOf(direction), minimumOut: MINIMUM, maxFeeMist, beside }], ["submit", { confirmInWallet: true }]];

test("a press on a shortage only reads the balance again, and the second tap of a double tap never trades", async (t) => {
  for (const direction of ["buy", "sell"] as const) {
    const rail = await panel(t, direction);
    await rail.show(SHORT);
    assert.equal(rail.button().textContent, direction === "buy" ? "Not enough SUI" : "Not enough TOAD");
    await rail.press();
    await rail.show(FULL);
    await rail.secondTap();
    assert.deepEqual(rail.calls(), [["rereadBalances"]]);
    await rail.press();
    assert.deepEqual(rail.calls(), traded(direction), "the next press trades once, with the minimum on screen");
  }
});

test("a finger or a key that went down on the shortage never trades when it lifts on a ready button", async (t) => {
  const rail = await panel(t, "sell");
  await rail.show(SHORT);
  await rail.send(["pointerdown", { pointerId: 1 }]);
  await rail.show(FULL);
  await rail.send(["pointerup", { pointerId: 1 }], ["click", { pointerId: 1, detail: 1 }]);
  await rail.show(SHORT);
  await rail.send(["keydown", { key: " " }]);
  await rail.show(FULL);
  await rail.send(["keyup", { key: " " }], ["click", {}]);
  assert.deepEqual(rail.calls(), []);
});

test("a trade the last check refused is cancelled first, and a coin that pays by route is read again too", async (t) => {
  const rail = await panel(t, "buy");
  let routed = 0;
  await rail.show(FULL, { reread: () => { routed += 1; } });
  await rail.set("buy", { phase: "blocked", input: inputOf("buy"), attempt: 1, block: { code: "insufficient-balance", stage: "balance", message: "Your balance changed." } } as unknown as State);
  assert.equal(rail.button().textContent, "Not enough SUI");
  await rail.press();
  assert.deepEqual([rail.calls(), routed], [[["cancel"], ["rereadBalances"]], 1]);
});

test("a changed trade is approved by its own id, and Cancel only cancels", async (t) => {
  const rail = await panel(t, "sell");
  await rail.show(FULL);
  await rail.set("sell", { phase: "review", input: inputOf("sell"), attempt: 1, changes: [], review: { id: "review-7", signer: { kind: "wallet" }, facts: [] } } as unknown as State);
  await rail.press();
  assert.deepEqual(rail.calls(), [["approve", "review-7"]]);
  await act(async () => [...rail.host.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!.click());
  assert.deepEqual(rail.calls().map(([name]) => name), ["cancel"]);
});

test("while a sent trade has no known result, neither side trades, and its search takes the place of the wallets", async (t) => {
  const rail = await panel(t, "sell");
  await rail.show(FULL);
  const choosing = { phase: "choosing-signer", input: inputOf("sell"), attempt: 1 } as State;
  await rail.set("sell", choosing);
  assert.equal(rail.button(), null, "the wallets stand in the button's place");
  await rail.set("buy", { phase: "ambiguous", input: inputOf("buy"), attempt: 1, digest: "d", reason: "submission-unknown", message: "Check it." } as State);
  assert.equal(rail.button().textContent, "Checking your last buy");
  assert.doesNotMatch(rail.host.textContent!, /Connect Sui wallet/);
  assert.match(rail.host.textContent!, /Cancel/);
  await rail.press();
  assert.deepEqual(rail.calls(), []);
});

test("a trade left open by a reload holds the button while it is looked for, then only warns", async (t) => {
  const rail = await panel(t, "sell");
  await rail.show(FULL, {}, { side: "buy", now: "checking" });
  assert.equal(rail.button().textContent, "Checking your last buy");
  await rail.press();
  assert.deepEqual(rail.calls(), []);
  await rail.show(FULL, {}, { side: "buy", now: "unsure" });
  assert.match(rail.host.textContent!, /Your last buy may still go through\. Blast on another device won’t warn you about it\. Check your activity before you buy again\./);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("sell"));
  const saying = (notice: object) => rail.set("sell", { ...editing("sell"), notice } as State);
  await saying({ tone: "caution", message: "Transaction d is still unresolved.", unresolved: true });
  assert.doesNotMatch(rail.host.textContent!, /still unresolved/, "one line about the same trade");
  assert.match(rail.host.textContent!, /Your last buy may still go through/);
  await saying({ tone: "caution", message: "The wallet did not connect." });
  assert.match(rail.host.textContent!, /The wallet did not connect\./, "the warning never hides a problem");
});

test("while the last buy may still go through, one press never buys again: the button asks, and another amount asks again", async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL, {}, { side: "buy", now: "unsure" });
  await rail.press();
  assert.deepEqual(rail.calls(), [], "the first press only asks");
  assert.equal(rail.button().textContent, "You may buy twice. Confirm buy");
  await rail.secondTap();
  assert.deepEqual(rail.calls(), [], "a double tap is one press");
  await rail.set("buy", { ...editing("buy"), input: { ...inputOf("buy"), amount: "20" } } as State);
  assert.doesNotMatch(rail.button().textContent!, /twice/);
  await rail.set("buy", editing("buy"));
  assert.doesNotMatch(rail.button().textContent!, /twice/, "back at the first amount, the question is forgotten");
  await rail.press();
  assert.deepEqual(rail.calls(), []);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy"), "the confirmed one buys once");
  await rail.press();
  assert.deepEqual(rail.calls(), [], "and the one after it is asked about too");
  await rail.show(FULL);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy"), "nothing is asked once the last buy is over");
});

test("with a buy and a sell both open, each side asks about its own", async (t) => {
  const rail = await panel(t, "sell");
  await rail.show(FULL, {}, { side: "buy", now: "unsure", both: true });
  assert.match(rail.host.textContent!, /Your last sell may still go through/);
  await rail.press();
  assert.deepEqual(rail.calls(), []);
  assert.equal(rail.button().textContent, "You may sell twice. Confirm sell");
  await rail.press();
  assert.deepEqual(rail.calls(), traded("sell"));
});

const FEE_LINE = "Blast can’t pay the network fee right now.";
const feeAsked = (maxFeeMist: bigint) => ({ phase: "blocked", input: inputOf("buy"), attempt: 1, block: { code: "wallet-pays-fee", stage: "simulation", message: FEE_LINE, details: [], maxFeeMist } }) as State;
const TAKEN_BACK = [["edit", { ...inputOf("buy"), minimumOut: undefined, maxFeeMist: undefined, beside: undefined }]];

test("when Blast cannot pay the network fee, the form says so and only the next press pays it from the wallet", async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy"));
  await rail.set("buy", feeAsked(2_820_419n));
  assert.match(rail.host.textContent!, /Blast can’t pay the network fee/);
  assert.match(rail.host.textContent!, /Up to 0\.002820419\u00a0SUI/);
  assert.match(rail.button().textContent!, /^Buy /);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy", 2_820_419n));
  await rail.set("buy", { ...editing("buy"), input: { ...inputOf("buy"), amount: "20", maxFeeMist: 2_820_419n } } as State);
  assert.doesNotMatch(rail.host.textContent!, /Up to/);
  await rail.press();
  assert.deepEqual(rail.calls()[0], ["edit", { ...inputOf("buy"), amount: "20", minimumOut: MINIMUM, maxFeeMist: undefined, beside: undefined }], "the yes was for that trade only");
});

test("on a phone, a network fee that Blast cannot pay stands under the amount and in the total before it is paid", async (t) => {
  const rail = await phonePanel(t, "buy");
  const total = () => rail.host.querySelector("button[aria-expanded] b")?.textContent ?? "";
  await rail.press();
  rail.calls();
  await rail.set("buy", feeAsked(2_820_419n));
  assert.equal(rail.host.querySelector('[data-trade-panel="pay"] [role="status"]')!.textContent, FEE_LINE);
  assert.match(total(), /0\.002820419\u00a0SUI/);
  assert.deepEqual(rail.calls(), []);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy", 2_820_419n));
});

for (const [name, change] of [
  ["slippage", { input: { ...inputOf("buy"), slippageBps: 500n } }],
  ["amount", { input: { ...inputOf("buy"), amount: "20" } }],
  ["coin that pays", { payment: { payAsset: { symbol: "USDC", decimals: 6, quote: { coinType: "0x5::usdc::USDC", decimals: 6, symbol: "USDC", iconUrl: null } }, payBalance: { status: "ready", atoms: 100_000_000n } } }],
  ["open trade", { last: { side: "buy", now: "unsure", digests: ["one"] } }],
] as const) test(`a network fee asked about for one trade is taken back for another ${name}`, async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL);
  await rail.press();
  await rail.set("buy", feeAsked(2_820_419n));
  rail.calls();
  const input = "input" in change ? change.input : inputOf("buy");
  await rail.set("buy", { ...feeAsked(2_820_419n), input } as State);
  await rail.show(FULL, "payment" in change ? change.payment as Partial<CurvePayment> : {}, "last" in change ? change.last : null);
  assert.deepEqual(rail.calls(), [["edit", { ...input, minimumOut: undefined, maxFeeMist: undefined, beside: undefined }]]);
});

test("a fee asked about before this form was here is never paid by its first press", async (t) => {
  const rail = await panel(t, "buy");
  await rail.set("buy", feeAsked(2_820_419n));
  await rail.show(FULL);
  assert.deepEqual(rail.calls(), TAKEN_BACK);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy"));
});

test("a yes to a network fee, or to buying twice, never passes to another wallet, nor back to the first", async (t) => {
  const walletOf = (identity: string) => ({ signedIn: true, pending: false, identity, address: "0x1", network: "mainnet", problem: null, retry() {} });
  t.after(() => { page.wallet = null; });
  page.wallet = walletOf("first");
  const unsure = { side: "buy", now: "unsure", digests: ["one"] } as const;
  const rail = await panel(t, "buy");
  await rail.show(FULL, {}, unsure);
  await rail.press();
  assert.match(rail.button().textContent!, /twice/);
  for (const next of ["second", "first"]) {
    page.wallet = walletOf(next);
    await rail.show(FULL, {}, unsure);
    assert.doesNotMatch(rail.button().textContent!, /twice/);
  }
  await rail.show(FULL);
  await rail.press();
  await rail.set("buy", feeAsked(2_820_419n));
  rail.calls();
  page.wallet = walletOf("second");
  await rail.show(FULL);
  assert.deepEqual(rail.calls(), TAKEN_BACK);
});

test("a lower price after the fee is asked about buys no less than was agreed to", async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL);
  await rail.press();
  await rail.set("buy", feeAsked(2_820_419n));
  rail.calls();
  await rail.show(FULL, {}, null, MINIMUM - 1n);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy", 2_820_419n));
});

test("a press on a button is not a yes to an open trade that turned up while it was held", async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL);
  await rail.send(["pointerdown", { pointerId: 1 }]);
  await rail.show(FULL, {}, { side: "buy", now: "unsure", digests: ["one"] });
  await rail.send(["pointerup", { pointerId: 1 }], ["click", { pointerId: 1, detail: 1 }]);
  assert.deepEqual(rail.calls(), []);
  await rail.press();
  assert.deepEqual([rail.button().textContent, rail.calls()], ["You may buy twice. Confirm buy", []]);
});

test("on a phone every description of the amount and of the button is there to be read, a message on screen or not", async (t) => {
  for (const lastTrade of [null, { side: "buy", now: "unsure" }] as const) {
    const { host } = await phonePanel(t, "buy", lastTrade);
    const described = [...host.querySelectorAll("[aria-describedby]")].flatMap((one) => one.getAttribute("aria-describedby")!.split(" "));
    assert.ok(described.length >= 3);
    assert.deepEqual(described.filter((id) => !document.getElementById(id)), []);
    const field = host.querySelector("input[data-keypad]")!;
    assert.match(field.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent).join(" "), /100/, "the balance");
  }
});

test("a new price for the coin that pays buys no less than was agreed to, for the same payment", async (t) => {
  const usdc = { symbol: "USDC", decimals: 6, quote: { coinType: "0x5::usdc::USDC", decimals: 6, symbol: "USDC", iconUrl: null } };
  const paid = (quoteId: string, quoteAmount: string): Partial<CurvePayment> => ({ payAsset: usdc, payBalance: { status: "ready", atoms: 100_000_000n }, funding: quoteAmount,
    payment: { coinType: "0x5::usdc::USDC", symbol: "USDC", decimals: 6, quoteId, quoteAmount, expiresAtMs: Date.now() + 20_000 } });
  const rail = await panel(t, "buy");
  await rail.show(FULL, paid("first", "3000000000"));
  await rail.press();
  await rail.set("buy", feeAsked(2_820_419n));
  rail.calls();
  await rail.show(FULL, paid("second", "2900000000"), null, MINIMUM - 1n);
  assert.deepEqual(rail.calls(), []);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy", 2_820_419n));
});

test("the last buy unsure and Blast not paying: the third press buys, and says what it agrees to", async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL, {}, { side: "buy", now: "unsure", digests: ["one"] });
  await rail.press();
  assert.deepEqual([rail.button().textContent, rail.calls()], ["You may buy twice. Confirm buy", []]);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy", undefined, ["one"]));
  await rail.set("buy", feeAsked(2_820_419n));
  assert.equal(rail.button().textContent, "You may buy twice. Confirm buy");
  assert.match(rail.host.textContent!, /Blast can’t pay the network fee/);
  assert.match(rail.host.textContent!, /Up to 0\.002820419\u00a0SUI/);
  await rail.press();
  assert.deepEqual(rail.calls(), traded("buy", 2_820_419n, ["one"]));
});

test("the wait for the coin that pays is read out as its balance, not as the price", async (t) => {
  const rail = await panel(t, "buy");
  await rail.show(FULL, { ready: false, payBalance: { status: "loading" } });
  assert.match(rail.host.textContent!, /Checking your balance/);
  await rail.show(FULL, { ready: false, payBalance: { status: "ready", atoms: 100_000_000_000n } });
  assert.match(rail.host.textContent!, /Finding the best price/);
});
