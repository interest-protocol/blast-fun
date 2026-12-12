import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CREATE_TEST_SUI_QUOTE_TYPE } = await import("@blast/core/modules/social/contracts/create.ts");
const { LaunchpadSignerProvider } = await import("../transaction/LaunchpadSignerProvider");
const { TradeRail } = await import("./TradeRail");
type Input = import("./curve-adapter").CurveTradeInput;
type State = import("../transaction/action-machine").ActionState<Input>;

/* 15 TOAD held at 6 decimals; 20 TEST_SUI held at 9. */
const HELD_MEME = 15_000_000n;
const HELD_QUOTE = 20_000_000_000n;
const base: Input = { launchId: "0x1", direction: "sell", amount: "", slippageBps: 100n };
const asset = { symbol: "TOAD", decimals: 6, quote: { coinType: CREATE_TEST_SUI_QUOTE_TYPE, decimals: 9, symbol: "TEST_SUI", iconUrl: null } };
const frozen = (state: State) => ({ getState: () => state, subscribe: () => () => {}, onInvalidate: () => () => {}, edit() {}, submit() {}, chooseSigner() {}, cancel() {}, approve() {}, recheck() {}, acknowledge() {} });

/* A quote for any amount that parses. The curve really does quote an amount larger than the
   wallet holds -- that is why the button lit up and offered it -- so withholding the quote here
   would disable the button for the wrong reason and the assertions below would prove nothing.
   `minimumAtomic` is what `hasQuote` reads. */
const quote = () => ({ receive: "1", minimum: "1", minimumAtomic: 1n });

const editing = (direction: "buy" | "sell", amount: string): State =>
  ({ phase: "editing", input: { ...base, direction, amount }, attempt: 0, notice: null });

async function field(direction: "buy" | "sell", amount: string, pending = false) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const session = {
    controllers: { buy: frozen(editing("buy", amount)), sell: frozen(editing("sell", amount)) },
    direction,
    setDirection() {},
    /* Pending keeps the previous balance on screen -- that is the case the guard is for. With
       `balances` dropped to undefined the `balance !== null` term short-circuits and the pending
       term is never reached, so the assertion would hold with the guard deleted. */
    balances: { quote: HELD_QUOTE, meme: HELD_MEME },
    balancesPending: pending,
    refresh() {},
  };
  const root = createRoot(container);
  await act(async () => root.render(<LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>
    <TradeRail session={session} asset={asset} ready reading={false} problem={null} estimate={quote} receipt={() => null} paymentHeld={null} />
  </LaunchpadSignerProvider>));
  /* The rail renders an inert copy of the other direction; only the live one is asserted on. */
  const live = <T extends Element>(nodes: Iterable<T>) => [...nodes].filter((node) => node.closest(".held") === null);
  const input = live(container.querySelectorAll("input[aria-invalid]"))[0] ?? null;
  const submit = live(container.querySelectorAll("button[data-trade]"))[0] as HTMLButtonElement | undefined;
  const help = live(container.querySelectorAll("[id$='-help']"))[0] ?? null;
  return {
    invalid: input?.getAttribute("aria-invalid") ?? null,
    disabled: submit?.disabled ?? null,
    help: help?.textContent ?? null,
    /* The help line is the balance. Being over must redden it, never replace it. */
    helpMarked: help === null ? null : help.className !== "",
    cleanup: () => { root.unmount(); container.remove(); },
  };
}

test("an amount above the balance is refused, and the button does not offer it", async () => {
  /* The reported bug: a well-formed amount parses, so the field read clean and the button stayed
     live offering a trade that cannot settle. The button is the half that matters -- it is gated by
     `valid`, not by the error text, so lighting the ring alone would be worse than doing nothing. */
  const over = await field("sell", "999999999");
  assert.equal(over.invalid, "true", "the field did not mark itself invalid");
  assert.equal(over.disabled, true, "the button still offered a trade larger than the balance");
  /* The balance stays on screen and goes red, rather than being replaced by prose saying the same
     number. A first version of this fix wrote "You hold 15 TOAD." into the help line and silently
     removed the balance, its exact-value inspector and the context for Max -- which an existing
     routed-payment test caught. */
  assert.match(over.help ?? "", /Balance:/, "the over-balance state replaced the balance line");
  assert.equal(over.helpMarked, true, "the balance line was not marked as over");
  over.cleanup();

  /* Buying spends the quote coin, and `balance` is already the right side of the market, so the
     same comparison covers it. */
  const buy = await field("buy", "21");
  assert.equal(buy.invalid, "true", "a buy above the quote balance was accepted");
  assert.equal(buy.disabled, true);
  buy.cleanup();
});

test("spending the whole balance is allowed, to the last atom", async () => {
  /* Jose, 2026-12-11: "People can spend as much as they want." A `>=` here instead of `>` would
     refuse Max and make the one control for spending everything impossible to use. */
  const exact = await field("sell", "15");
  assert.equal(exact.invalid, "false", "spending the entire balance was refused");
  assert.equal(exact.disabled, false, "the button refused a trade the wallet can settle");
  exact.cleanup();

  const overByOneAtom = await field("sell", "15.000001");
  assert.equal(overByOneAtom.invalid, "true", "one atom over the balance was accepted");
  overByOneAtom.cleanup();
});

test("a balance that has not arrived is not treated as insufficient", async () => {
  /* The opposite failure, and the worse one: a balance we are not sure of refusing a legitimate
     trade means a slow or refreshing wallet read blocks trading. The balance on screen here is the
     previous one and a refresh is in flight, which is what the trader sees after a trade settles:
     stale is not the same as known, and not-sure is not over. */
  const pending = await field("sell", "999999999", true);
  assert.equal(pending.invalid, "false", "a trade was refused against a balance still refreshing");
  pending.cleanup();
});
