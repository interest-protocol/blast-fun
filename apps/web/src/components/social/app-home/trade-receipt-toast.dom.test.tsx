import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { keepToast, lifeOfToast } = await import("#web/components/blast-ui/toast-actions.ts");
const { tradeToastId } = await import("./own-trades.ts");
const { correctPaid, showFailedTrade, showTradeReceipt, showTradeStarted } = await import("./trade-receipt-toast.tsx");
const { showBuyResult } = await import("./quick-buy-result.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");

const NOVA = { coinType: "0xc01::nova::NOVA", symbol: "NOVA" };
const BUY = { action: { coin: { coin_type: NOVA.coinType, symbol: "NOVA", icon_url: null } }, amount: "2", pill: { coin: "SUI" } } as unknown as Parameters<typeof correctPaid>[0];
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

test("a buy the curve gave change for says what it paid, also when a late check shows the receipt again", async () => {
  const digest = "c".repeat(44);
  const receipt = { id: "quick-buy:change", coin: NOVA, side: "buy", digest, paid: "2 SUI" } as const;
  showTradeReceipt({ ...receipt, status: "pending" });
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the sent buy");
  correctPaid(BUY, digest, "1.25 SUI");
  await waitFor(() => says("Bought NOVA for 1.25 SUI"), "what was paid");
  keepToast(tradeToastId(digest), Infinity);
  showTradeReceipt({ ...receipt, status: "confirmed" });
  await act(async () => undefined);
  assert.equal(lifeOfToast(tradeToastId(digest)), Infinity, "words being written in it keep it");
  assert.equal(words().filter((each) => each.includes("NOVA for 1.25 SUI")).length, 1, "still what was paid, once");
  assert.ok(!says("Buying NOVA"));
});

test("a buy paid with another coin says what left the wallet, also when Sui confirms it later", async () => {
  const ended: unknown[] = [];
  const job = { buy: BUY, toast: "quick-buy:other-coin", isCurrentViewer: () => true, show: (how: string, _why?: string, money?: string) => ended.push([how, money]) } as unknown as Parameters<typeof showBuyResult>[0];
  let asked = 0;
  const recheck = async () => { asked += 1; return "confirmed" as const; };
  showBuyResult(job, { kind: "ok", sent: true, digest: "d".repeat(44), paid: "12.4 USDC → 5 SUI", recheck }, () => {});
  await waitFor(() => says("Buying NOVA for 12.4 USDC → 5 SUI"), "the sent buy");
  assert.deepEqual(ended, []);
  await waitFor(() => ended.length > 0, "the answer of Sui", 6_000);
  assert.deepEqual([ended, asked], [[["confirmed", "12.4 USDC"]], 1]);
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
