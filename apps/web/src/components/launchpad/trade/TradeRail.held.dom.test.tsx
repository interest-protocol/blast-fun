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

async function railOn(t: import("node:test").TestContext, phone: boolean, direction: "buy" | "sell" = "sell") {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: phone && query.includes("760px") }));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>
    <TradeRail session={{ ...session, direction }} asset={asset} ready reading={false} problem={null} estimate={() => null} receipt={() => null} paymentHeld={<p role="status">No route from USDC to SUI for this amount.</p>} />
  </LaunchpadSignerProvider>));
  const held = container.querySelector("[data-coin-trade] div.held[aria-hidden='true'][inert]");
  const docked = container.querySelector("[data-coin-trade][data-trade-dock] [role='tabpanel'] > .dock button")?.textContent ?? null;
  const pinned = container.querySelector("[data-coin-trade] [role='tabpanel'] > [data-trade-action] button")?.textContent ?? null;
  await act(async () => root.unmount());
  container.remove();
  return { held, docked, pinned };
}

test("Sell holds Buy's payment notice on desktop only: the phone sheet has its own fixed height", async (t) => {
  assert.ok((await railOn(t, false)).held, "desktop holds the slot");
  assert.equal((await railOn(t, true)).held, null, "the phone sheet does not");
});

// A short phone (Safari's bars showing) made Buy taller than the sheet, so its button sat below the fold.
test("on a phone both sides dock the action on the sheet's bottom edge; desktop never docks", async (t) => {
  assert.match((await railOn(t, true, "buy")).docked ?? "", /Buy/, "phone Buy");
  assert.match((await railOn(t, true, "sell")).docked ?? "", /Sell/, "phone Sell");
  assert.equal((await railOn(t, false, "buy")).docked, null, "desktop Buy");
});

// On 2026-12-22 the bottom bar covered Buy on a laptop window under 700px tall, so a trader had to scroll to press it.
test("off a phone both sides pin the action, so a short window never hides it", async (t) => {
  assert.match((await railOn(t, false, "buy")).pinned ?? "", /Buy/, "desktop Buy");
  assert.match((await railOn(t, false, "sell")).pinned ?? "", /Sell/, "desktop Sell");
  assert.equal((await railOn(t, true, "buy")).pinned, null, "the phone docks it instead");
});
