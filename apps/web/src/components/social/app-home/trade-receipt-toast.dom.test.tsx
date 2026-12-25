import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { toast } = await import("sonner");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { tradeToastId } = await import("./own-trades.ts");
const { alreadyTrading, correctPaid, showFailedTrade, showTradeReceipt, showTradeStarted } = await import("./trade-receipt-toast.tsx");
const { followTurn, showBuyResult, showLeftBuy } = await import("./quick-buy-result.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { BUY_MODE_COIN } = await import("#web/components/blast-ui/blocks/home/desktop/buy-mode.ts");
const { answerFeel } = await import("#web/components/blast-feel/feel-play.ts");
const { LONGEST_MS, ownTrades, showTrade, TRADE_COIN } = await import("#web/components/blast-feel/trade-show.ts");
const { coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { keepOpenTrade, leaveOpenTrade, leftOpen } = await import("#web/components/launchpad/trade/open-trade.ts");

const NOVA = { coinType: "0xc01::nova::NOVA", symbol: "NOVA" };
const BUY = { action: { coin: { coin_type: NOVA.coinType, symbol: "NOVA", icon_url: null } }, amount: "2", pill: { coin: "SUI" } } as unknown as Parameters<typeof correctPaid>[0]["buy"];
const boughtBy = (toast: string) => ({ buy: BUY, toast, isCurrentViewer: () => true });
const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " "));
const says = (text: string) => words().some((each) => each.includes(text));

const root = createRoot(document.body.appendChild(document.createElement("div")));
await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
test.after(async () => act(async () => root.unmount()));

test("a buy says Buying from the press on, and lets the button go only when the result is on the page", async () => {
  const id = showTradeStarted({ coin: NOVA, side: "buy", paid: "2 SUI" }, () => true);
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the Buying message");

  const onPage: string[][] = [];
  const letGo = () => onPage.length;
  showTradeReceipt({ id, coin: NOVA, side: "buy", status: "confirmed", digest: "a".repeat(44), paid: "2 SUI", onShown: () => onPage.push(words()) });
  assert.equal(letGo(), 0, "not in the same tick: the message is not drawn yet");
  assert.ok(says("Buying NOVA"), "Buying is still there meanwhile");

  await waitFor(() => letGo() > 0, "the button may let go");
  assert.ok(onPage[0]!.some((each) => each.includes("Bought NOVA for 2 SUI")), "the result was on the page at that moment");
  await waitFor(() => !says("Buying NOVA"), "Buying is gone");
  assert.equal(letGo(), 1, "once");
});

test("a trade in line says Waiting in the corner until its turn comes, and one a person closed stays closed", async () => {
  const shown = { side: "sell", coin: coinKey(NOVA.coinType)!, symbol: "NOVA", wallet: "0xline", amount: "25%" } as const;
  const sale = showTrade(shown);
  const id = showTradeStarted({ coin: NOVA, side: "sell", share: "25%" }, () => true);
  await waitFor(() => says("Selling 25% of NOVA"), "the press");
  sale("waiting");
  await waitFor(() => says("Waiting to sell 25% of NOVA") && !says("Selling 25%"), "the wait");
  sale("going");
  await waitFor(() => says("Selling 25% of NOVA") && !says("Waiting"), "its turn");
  await act(async () => { toast.dismiss(id); });
  await waitFor(() => !says("Selling 25%"), "closed");
  sale("waiting");
  assert.ok(!toast.getToasts().some((each) => each.id === id));
  sale("unknown");
});

test("a second press on a coin on its way says why it does nothing", async () => {
  alreadyTrading("buy", "NOVA");
  await waitFor(() => says("Already buying NOVA. One press is enough."), "a second buy");
  alreadyTrading("sell", "NOVA");
  await waitFor(() => says("Already selling NOVA. One press is enough."), "a second sale");
});

test("a buy the curve gave change for says what it paid, also when a late check shows the receipt again", async () => {
  const digest = "c".repeat(44);
  const receipt = { id: "quick-buy:change", coin: NOVA, side: "buy", digest, paid: "2 SUI" } as const;
  showTradeReceipt({ ...receipt, status: "pending" });
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the sent buy");
  correctPaid(boughtBy(receipt.id), digest, "1.25 SUI");
  await waitFor(() => says("Bought NOVA for 1.25 SUI"), "what was paid");
  showTradeReceipt({ ...receipt, status: "confirmed" });
  await act(async () => undefined);
  assert.equal(words().filter((each) => each.includes("NOVA for 1.25 SUI")).length, 1, "still what was paid, once");
  assert.ok(!says("Buying NOVA"));
});

test("a buy paid with another coin says what left the wallet, also when Sui confirms it later; its coin page is told", async () => {
  const ended: unknown[] = [];
  const place = { launchId: "0x1a", address: "0xb0b" };
  const buy = { ...BUY, action: { coin: { ...BUY.action.coin, launch_id: place.launchId } } };
  keepOpenTrade(place, { digest: "d".repeat(44), side: "buy", sponsored: true });
  leaveOpenTrade("d".repeat(44));
  assert.equal(leftOpen(place).length, 1);
  const job = { buy, walletAddress: place.address, toast: "quick-buy:other-coin", isCurrentViewer: () => true, show: (how: string, _why?: string, money?: string) => ended.push([how, money]) } as unknown as Parameters<typeof showBuyResult>[0];
  let asked = 0;
  const recheck = async () => { asked += 1; return "confirmed" as const; };
  showBuyResult(job, { kind: "ok", sent: true, digest: "d".repeat(44), paid: "12.4 USDC → 5 SUI", recheck }, () => {});
  await waitFor(() => says("Buying NOVA for 12.4 USDC → 5 SUI"), "the sent buy");
  assert.deepEqual(ended, []);
  await waitFor(() => ended.length > 0, "the answer of Sui", 6_000);
  assert.deepEqual([ended, asked], [[["confirmed", "12.4 USDC"]], 1]);
  assert.deepEqual(leftOpen(place), []);
});

test("a curve buy whose page is left was not sent while it waited, and may have been sent after its turn came", async () => {
  const ended: unknown[] = [];
  const job = (toast: string) => ({ ...boughtBy(toast), ...followTurn((...said) => ended.push(said.slice(0, 2))) });
  const [waiting, going, wallet] = [job("quick-buy:left-in-line"), job("quick-buy:left-going"), job("quick-buy:left-wallet")];
  waiting.show("waiting");
  showLeftBuy(waiting, "page");
  await waitFor(() => says("NOVA not bought. You left the page before its turn. Nothing was sent."), "nothing was sent");
  going.show("waiting");
  going.show("going");
  showLeftBuy(going, "page");
  await waitFor(() => says("Couldn’t follow the buy. See your activity before trying again."), "nobody can say");
  assert.deepEqual(ended, [
    ["waiting", undefined], ["failed", "You left the page before its turn. Nothing was sent."],
    ["waiting", undefined], ["going", undefined], ["unknown", "Couldn’t follow the buy. See your activity before trying again."],
  ]);
  wallet.show("waiting");
  showLeftBuy(wallet, "shell");
  await waitFor(() => says("NOVA not bought. The screen changed before its turn. Nothing was sent. Try again."), "the wallet went, the trader left no page");
});

test("a sale that fails on Sui takes the place of Selling, and reports itself too", async () => {
  const id = showTradeStarted({ coin: NOVA, side: "sell", share: "25%" }, () => true);
  await waitFor(() => says("Selling 25% of NOVA"), "the Selling message");
  let shown = 0;
  showFailedTrade(id, "b".repeat(44), "Sale failed on Sui.", () => { shown += 1; });
  assert.equal(shown, 0);
  await waitFor(() => shown === 1 && says("Sale failed on Sui."), "the failure");
  await waitFor(() => !says("Selling 25%"), "Selling is gone");
});

test("hidden amounts take the money out of the corner messages, also of those already there", async (t) => {
  document.documentElement.setAttribute("data-blast-ui", "");
  t.after(async () => {
    await act(async () => setShellPref("amountsHidden", false));
    document.documentElement.removeAttribute("data-blast-ui");
  });
  showTradeReceipt({ id: "quick-buy:hides", coin: NOVA, side: "buy", status: "confirmed", digest: "e".repeat(44), paid: "7 SUI" });
  showTradeReceipt({ id: "sale:hides", coin: NOVA, side: "sell", status: "confirmed", digest: "f".repeat(44), amount: "1,234" });
  await waitFor(() => says("Bought NOVA for 7 SUI") && says("Sold 1,234 NOVA"), "both amounts");
  await act(async () => setShellPref("amountsHidden", true));
  assert.ok(says("Bought NOVA") && says("Sold •••• NOVA"), words().join(" | "));
  assert.doesNotMatch(words().join(" "), /7 SUI|1,234/);
});

test("a result that is never drawn still lets the button go", async (t) => {
  await act(async () => root.render(null));
  t.after(async () => act(async () => root.render(<ToastProvider>{null}</ToastProvider>)));
  let shown = 0;
  showTradeReceipt({ id: "quick-buy:gone", coin: NOVA, side: "buy", status: "confirmed", digest: null, paid: "2 SUI", onShown: () => { shown += 1; } });
  await waitFor(() => shown === 1, "the button may let go", 3_000);
});

/** The messages asked for, drawn or not yet. */
const messages = () => toast.getToasts().map(({ id }) => id);

async function closeAll() {
  await act(async () => { for (const { id } of toast.getToasts()) toast.dismiss(id); });
  await waitFor(() => words().length === 0, "a page without messages");
}

/** A coin on a page without messages, in Blast mode with its own words for its trades. `heard` is every sound the page is asked to play. */
async function coinOnPage(t: import("node:test").TestContext, inMode: boolean) {
  await closeAll();
  const box = document.body.appendChild(document.createElement("div"));
  box.setAttribute(TRADE_COIN, coinKey(NOVA.coinType)!);
  if (inMode) box.setAttribute(BUY_MODE_COIN, "");
  box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40, height: 40 }) as DOMRect;
  const look = { over: box as Element };
  document.elementFromPoint = () => look.over;
  const heard: string[] = [];
  const stop = answerFeel(({ kind }, options) => { heard.push(`${kind} ${options?.id}`); });
  t.after(async () => {
    stop();
    box.remove();
    ownTrades.setState(new Map(), true);
    await closeAll();
  });
  const press = (side: "buy" | "sell") => {
    const show = showTrade({ side, coin: coinKey(NOVA.coinType)!, symbol: "NOVA", wallet: "0xme", amount: side === "buy" ? "2 SUI" : "25%", into: "SUI" });
    return { show, id: showTradeStarted({ coin: NOVA, side, ...(side === "buy" ? { paid: "2 SUI" } : { share: "25%" }) }, () => true) };
  };
  return { heard, press, hide: () => { look.over = document.createElement("dialog"); } };
}

test("a coin in Blast mode tells its own trade: no message, and one ka-ching from the trade itself", async (t) => {
  const { heard, press } = await coinOnPage(t, true);
  for (const side of ["buy", "sell"] as const) {
    const digest = (side === "buy" ? "m" : "n").repeat(44);
    const { id, show } = press(side);
    let free = 0;
    showTradeReceipt({ id, coin: NOVA, side, status: "confirmed", digest, paid: "2 SUI", onShown: () => { free += 1; show("confirmed"); } });
    assert.equal(free, 1, "the button may let go");
  }
  assert.deepEqual(messages(), []);
  assert.deepEqual(heard, [`buy ${"m".repeat(44)}`, `sell ${"n".repeat(44)}`]);
});

test("the message comes when the coin is out of sight at the answer, still with one ka-ching", async (t) => {
  const { heard, hide, press } = await coinOnPage(t, true);
  const { id } = press("buy");
  hide();
  showTradeReceipt({ id, coin: NOVA, side: "buy", status: "confirmed", digest: "g".repeat(44), paid: "2 SUI" });
  await waitFor(() => says("Bought NOVA for 2 SUI"), "the message");
  assert.deepEqual([...new Set(heard)], [`buy ${"g".repeat(44)}`]);
});

test("the message comes when the trade was not made, and when nobody can say", async (t) => {
  const { heard, press } = await coinOnPage(t, true);
  const sale = press("sell");
  showFailedTrade(sale.id, "h".repeat(44), "Sale failed on Sui.", () => sale.show("failed", "Sale failed on Sui."));
  await waitFor(() => says("Sale failed on Sui."), "the failure");

  const buy = press("buy");
  assert.ok(!messages().includes(buy.id));
  buy.show("unknown");
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the buy nobody can tell the end of");
  assert.ok(!heard.some((each) => /^(buy|sell) /.test(each)), "no ka-ching for either");
  showTradeReceipt({ id: buy.id, coin: NOVA, side: "buy", status: "confirmed", digest: "i".repeat(44), paid: "2 SUI" });
  await waitFor(() => says("Bought NOVA for 2 SUI") && !says("Buying NOVA"), "its late answer, in the same message");
});

test("a trade with no answer brings its message when the coin stops telling it", async (t) => {
  const { press } = await coinOnPage(t, true);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { id } = press("buy");
  t.mock.timers.tick(LONGEST_MS - 1);
  await Promise.resolve();
  assert.deepEqual(messages(), []);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.deepEqual(messages(), [id]);
  t.mock.timers.reset();
});

test("a late first buy brings its own message while a second buy of the same coin is on the coin", async (t) => {
  const { heard, press } = await coinOnPage(t, true);
  const first = press("buy");
  const receipt = { id: first.id, coin: NOVA, side: "buy", digest: "o".repeat(44), paid: "2 SUI" } as const;
  showTradeReceipt({ ...receipt, status: "pending" });
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the sent buy");
  first.show("unknown");
  await closeAll();

  const second = press("buy");
  showTradeReceipt({ ...receipt, status: "confirmed", onShown: () => first.show("confirmed") });
  await waitFor(() => says("Bought NOVA for 2 SUI"), "the first buy's own message");
  showTradeReceipt({ id: second.id, coin: NOVA, side: "buy", status: "confirmed", digest: "p".repeat(44), paid: "2 SUI", onShown: () => second.show("confirmed") });
  assert.deepEqual(messages(), [tradeToastId(receipt.digest)], "the coin tells the second");
  assert.deepEqual([...new Set(heard)], [`buy ${"o".repeat(44)}`, `buy ${"p".repeat(44)}`]);
});

test("change from a curve is told by the coin, or by a message once the coin has stopped", async (t) => {
  const { press } = await coinOnPage(t, true);
  const { id, show } = press("buy");
  const digest = "j".repeat(44);
  showTradeReceipt({ id, coin: NOVA, side: "buy", status: "confirmed", digest, paid: "2 SUI", onShown: () => show("confirmed") });
  ownTrades.setState(new Map(), true);
  correctPaid(boughtBy(id), digest, "1.25 SUI");
  await waitFor(() => says("Bought NOVA for 1.25 SUI"), "what was paid");

  const next = press("buy");
  const nextDigest = "k".repeat(44);
  showTradeReceipt({ id: next.id, coin: NOVA, side: "buy", status: "confirmed", digest: nextDigest, paid: "2 SUI", onShown: () => next.show("confirmed") });
  correctPaid(boughtBy(next.id), nextDigest, "1.5 SUI");
  assert.deepEqual(messages(), [tradeToastId(digest)], "the coin says it");
});

test("a coin that shows no words keeps its messages: outside Blast mode, and in a post", async (t) => {
  const { press } = await coinOnPage(t, false);
  const { id } = press("buy");
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the Buying message");
  showTradeReceipt({ id, coin: NOVA, side: "buy", status: "confirmed", digest: "l".repeat(44), paid: "2 SUI" });
  await waitFor(() => says("Bought NOVA for 2 SUI"), "the Bought message");
});
