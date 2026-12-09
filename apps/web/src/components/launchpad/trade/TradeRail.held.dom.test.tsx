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

const input: Input = { launchId: "0x1", direction: "sell", amount: "", slippageBps: 100n };
const editing: State = { phase: "editing", input, attempt: 0, notice: null };
const asset = { symbol: "TOAD", decimals: 6, quote: { coinType: CREATE_TEST_SUI_QUOTE_TYPE, decimals: 9, symbol: "TEST_SUI", iconUrl: null } };
const frozen = (state: State) => ({ getState: () => state, subscribe: () => () => {}, onInvalidate: () => () => {}, edit() {}, submit() {}, chooseSigner() {}, cancel() {}, approve() {}, recheck() {}, acknowledge() {} });
const session = { controllers: { buy: frozen({ ...editing, input: { ...input, direction: "buy" } }), sell: frozen(editing) }, direction: "sell" as const, setDirection() {}, balances: { quote: 20_000_000_000n, meme: 15_000_000n }, refresh() {} };

async function heldOn(t: import("node:test").TestContext, phone: boolean) {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: phone && query.includes("760px") }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>
    <TradeRail session={session} asset={asset} ready reading={false} problem={null} estimate={() => null} receipt={() => null} paymentHeld={<p role="status">No route from USDC to SUI for this amount.</p>} />
  </LaunchpadSignerProvider>));
  const held = container.querySelector("[data-coin-trade] div.held[aria-hidden='true'][inert]");
  await act(async () => root.unmount());
  container.remove();
  return held;
}

test("Sell holds Buy's payment notice on desktop only: the phone sheet has its own fixed height", async (t) => {
  assert.ok(await heldOn(t, false), "desktop holds the slot");
  assert.equal(await heldOn(t, true), null, "the phone sheet does not");
});
