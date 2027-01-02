import assert from "node:assert/strict";
import test from "node:test";
import { NO_PAYMENT } from "../../../../test/fixtures/launchpad/trade/no-payment.ts";
import { installTestDom, isOff } from "../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { CREATE_TEST_SUI_QUOTE_TYPE } = await import("@blast/core/modules/social/contracts/create.ts");
const { LaunchpadSignerProvider } = await import("../transaction/LaunchpadSignerProvider");
const { TradeRail } = await import("./TradeRail");
type Input = import("./curve-adapter").CurveTradeInput;
type State = import("../transaction/action-machine").ActionState<Input>;

/*
 * Deliberately past a thousands separator and past what a double holds exactly: 123,456,789.012345
 * TOAD and 9,876,543,210.123456789 TEST_SUI. A comparison written on `Number(...)` of the displayed
 * text reads "123,456,789.012345" as NaN and is never over, which passed a suite whose fixture held
 * 15 and 20.
 */
const HELD_MEME = 123_456_789_012_345n;
const HELD_QUOTE = 9_876_543_210_123_456_789n;
const HELD_MEME_TEXT = "123,456,789.012345";
const base: Input = { launchId: "0x1", direction: "sell", amount: "", slippageBps: 100n };
const asset = { symbol: "TOAD", decimals: 6, quote: { coinType: CREATE_TEST_SUI_QUOTE_TYPE, decimals: 9, symbol: "TEST_SUI", iconUrl: null } };
const frozen = (state: State) => ({ getState: () => state, subscribe: () => () => {}, onInvalidate: () => () => {}, edit() {}, submit() {}, chooseSigner() {}, cancel() {}, approve() {}, recheck() {}, acknowledge() {} });

/* A quote for any amount that parses. The curve really does quote an amount larger than the
   wallet holds, so withholding the quote here would turn the button off for the wrong reason and the
   assertions below would prove nothing. */
const quote = () => ({ receive: "1", minimum: "1", minimumAtomic: 1n });

const editing = (direction: "buy" | "sell", amount: string, phase = "editing"): State =>
  ({ phase, input: { ...base, direction, amount }, attempt: 0, notice: null, review: { signer: { kind: "privy" } } }) as unknown as State;

/* A routed payment: USDC at 6 decimals, against the curve's quote at 9. The difference is the
   point -- parsing the amount at the quote's decimals instead reads 4 USDC as 4e9 and calls it
   over a 5e6 balance, a false red that no test with one set of decimals can see. */
const USDC_PAY = { symbol: "W", decimals: 6, quote: { coinType: "0xusdc::usdc::USDC", decimals: 6, symbol: "USDC", iconUrl: null } };

type Held = { quote: bigint; meme: bigint } | null;

async function field(
  direction: "buy" | "sell",
  amount: string,
  options: { pending?: boolean; balances?: Held; payBalance?: unknown; phone?: boolean; payAsset?: unknown; phase?: string } = {},
) {
  let rereads = 0;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const realMatchMedia = window.matchMedia;
  if (options.phone === true) {
    window.matchMedia = ((query: string) =>
      ({ ...realMatchMedia(query), matches: query.includes("760px") })) as typeof window.matchMedia;
  }
  const held = options.balances === undefined ? { quote: HELD_QUOTE, meme: HELD_MEME } : options.balances;
  const session = {
    controllers: {
      buy: frozen(editing("buy", amount, options.phase)),
      sell: frozen(editing("sell", amount, options.phase)),
    },
    direction,
    setDirection() {},
    balances: held,
    balancesPending: options.pending === true,
    refresh() {},
    rereadBalances() { rereads += 1; },
  };
  const root = createRoot(container);
  await act(async () => root.render(<AppRouterContext value={{} as never}><LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>
    <TradeRail session={session} asset={asset} ready reading={false} problem={null} estimate={amount ? quote : () => null} payment={{ ...NO_PAYMENT, payBalance: options.payBalance as never, payAsset: (options.payAsset ?? null) as never }} />
  </LaunchpadSignerProvider></AppRouterContext>));
  const input = container.querySelector("input[aria-invalid]");
  const button = container.querySelector<HTMLButtonElement>("button[data-trade]")!;
  const help = container.querySelector("[id$='-help']");
  return {
    tradeFacts: [...container.querySelectorAll('dl[aria-label="Costs and terms"] > div, dl[aria-label="Fees and terms"] > div')].map(row => row.textContent),
    invalid: input?.getAttribute("aria-invalid") ?? null,
    off: isOff(button),
    action: button.textContent,
    async press() {
      await act(async () => button.click());
      return { rereads, focused: document.activeElement === input };
    },
    help: help?.textContent ?? null,
    /* The tone attribute, not a class: the CSS-module stub hands back any name asked for, so a class
       check passed when the mark was switched to the one the stylesheet forbids. */
    helpTone: help?.getAttribute("data-tone") ?? null,
    /* What went wrong, above the button. */
    said: container.querySelector("section [role='alert']")?.textContent ?? "",
    cleanup: () => { root.unmount(); container.remove(); window.matchMedia = realMatchMedia; },
  };
}

test("over the balance: the button says which coin is short, and the press reads the balance again", async () => {
  /* The balance on screen is read once, so a wallet topped up after the page opened must have a way back
     that is not a reload: the press on the reason. */
  const over = await field("sell", "999999999999");
  assert.equal(over.invalid, "true", "the field did not mark itself invalid");
  assert.deepEqual([over.action, over.off, over.said], ["Not enough TOAD", true, ""]);
  assert.deepEqual(await over.press(), { rereads: 1, focused: true });
  /* The balance stays on screen and reddens. A first version wrote prose into this line and
     silently removed the balance, its exact-value inspector and the context for Max. */
  assert.match(over.help ?? "", /^Balance /, "the over state replaced the balance line");
  assert.equal(over.helpTone, "down", "the balance line did not take the colour-only tone");
  over.cleanup();

  /* Just over, not absurd: an amount past what a u64 of atoms holds takes the overflow refusal
     instead, which is a different path and would not exercise this one. */
  const buy = await field("buy", "9876543211");
  /* The displayed ticker, matching the balance line beside it. `TradeRail.test.tsx` forbids the raw
     TEST_SUI on the rail, and an earlier revision of this file pinned it. */
  assert.equal(buy.invalid, "true", "a buy above the quote balance was not marked");
  assert.equal(buy.action, "Not enough TSUI", "a buy named the wrong coin");
  buy.cleanup();
});

test("under the balance is left entirely alone", async () => {
  /* The case that catches a comparison inverted, or one that refuses every buy. */
  for (const [direction, amount] of [["sell", "1000"], ["buy", "1000"]] as const) {
    const under = await field(direction, amount);
    assert.equal(under.invalid, "false", `${direction} under the balance was marked invalid`);
    assert.equal(under.off, false, `${direction} under the balance was blocked`);
    assert.equal(under.said, "", `${direction} under the balance said something`);
    assert.equal(under.helpTone, null, `${direction} under the balance reddened the balance line`);
    under.cleanup();
  }
});

test("spending the whole balance is allowed, to the last atom", async () => {
  /* Jose, 2026-12-11: "People can spend as much as they want." A `>=` here would refuse Max. */
  const exact = await field("sell", HELD_MEME_TEXT.replaceAll(",", ""));
  assert.equal(exact.invalid, "false", "spending the entire balance was refused");
  assert.equal(exact.off, false, "spending the entire balance was blocked");
  exact.cleanup();

  const overByOneAtom = await field("sell", "123456789.012346");
  assert.equal(overByOneAtom.invalid, "true", "one atom over the balance was accepted");
  overByOneAtom.cleanup();
});

test("a balance we do not have is not treated as zero", async () => {
  /* Unknown is not over. `balance ?? 0n` makes every amount over before the read lands, and the
     suite passed that mutation when the fixture always had a balance. */
  const unknown = await field("sell", "999999999999", { balances: null });
  assert.equal(unknown.invalid, "false", "an unknown balance was read as insufficient");
  assert.equal(unknown.off, false, "an unknown balance blocked the trade");
  assert.equal(unknown.said, "", "an unknown balance warned about a number we do not have");
  unknown.cleanup();

  const pending = await field("sell", "999999999999", { pending: true, balances: null });
  assert.equal(pending.invalid, "false", "a refreshing balance was read as insufficient");
  assert.equal(pending.off, false, "a refreshing balance blocked the trade");
  pending.cleanup();
});

test("a routed buy is measured against the coin being paid, not the curve quote", async () => {
  /* The paying coin is not the curve quote here, and `balance` must follow the payment. Comparing
     against `balances.quote` instead passed every earlier version of this file. */
  const short = await field("buy", "500", { payBalance: { status: "ready", atoms: 100_000_000n } });
  assert.equal(short.invalid, "true", "a routed buy over the paying coin's balance was accepted");
  short.cleanup();

  const ample = await field("buy", "0.05", { payBalance: { status: "ready", atoms: 100_000_000n } });
  assert.equal(ample.invalid, "false", "a routed buy within the paying coin's balance was refused");
  ample.cleanup();

  /* A routed read still loading is unknown, not zero. */
  const loading = await field("buy", "500", { payBalance: { status: "loading" } });
  assert.equal(loading.invalid, "false", "a loading routed balance was read as insufficient");
  loading.cleanup();
});

test("phone Sell keeps minimum and fee rows in place without inventing a quote", async () => {
  const empty = await field("sell", "", { phone: true });
  empty.cleanup();
  assert.deepEqual(empty.tradeFacts.slice(0, 3), ["You get at least—", "Curve fee—", "Network feePaid by Blast"]);
  assert.equal(empty.off, true);

  const priced = await field("sell", "1", { phone: true });
  priced.cleanup();
  assert.deepEqual(priced.tradeFacts.slice(0, 2), ["You get at least1", "Curve fee—"]);
  assert.equal(priced.off, false);
});

test("the phone sell sheet says it too", async () => {
  const over = await field("sell", "999999999999", { phone: true });
  assert.equal(over.action, "Not enough TOAD");
  over.cleanup();
});

test("the whole quote balance on Buy is not a false red", async () => {
  /* `>=` instead of `>` on the buy side reddens Max and says "Not enough". The whole-balance test
     above is Sell only, so that mutation passed the suite. */
  const exact = await field("buy", "9876543210.123456789");
  assert.equal(exact.invalid, "false", "spending the entire quote balance was marked over");
  assert.equal(exact.off, false, "spending the entire quote balance was blocked");
  exact.cleanup();
});

test("a routed buy is parsed in the paying coin's decimals", async () => {
  /* Parsing at the curve quote's 9 decimals instead of USDC's 6 turns 4 USDC into 4e9 atoms and
     reddens a buy well within balance. Nothing caught that: the harness never passed `payAsset`,
     so every routed case here ran at the quote's decimals. */
  const within = await field("buy", "4", { payAsset: USDC_PAY, payBalance: { status: "ready", atoms: 5_000_000n } });
  assert.equal(within.invalid, "false", "4 USDC of 5 held was marked over");
  assert.equal(within.off, false, "4 USDC of 5 held was blocked");
  within.cleanup();

  const beyond = await field("buy", "6", { payAsset: USDC_PAY, payBalance: { status: "ready", atoms: 5_000_000n } });
  assert.equal(beyond.invalid, "true", "6 USDC of 5 held was accepted");
  beyond.cleanup();
});

test("a trade in flight is never told it is short", async () => {
  /* The preflight re-reads and passes before `review`, so from there on this comparison measures
     against a number the chain has already contradicted. Saying "not enough" beside a wallet popup
     that is confirming the trade states something known to be false. */
  for (const phase of ["signing", "preflighting", "connecting", "reconciling"]) {
    const live = await field("sell", "999999999999", { phase });
    assert.match(live.action, /^(Selling|Connecting wallet|Confirm in your wallet)…$/, `${phase} told the trader they were short mid-trade`);
    assert.equal(live.invalid, "false", `${phase} kept the field marked invalid mid-trade`);
    live.cleanup();
  }
});
