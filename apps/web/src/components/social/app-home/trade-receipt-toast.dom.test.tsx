import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { correctPaid, showFailedTrade, showTradeReceipt, showTradeStarted } = await import("./trade-receipt-toast.tsx");

const NOVA = { coinType: "0xc01::nova::NOVA", symbol: "NOVA" };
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
  const buy = { action: { coin: { coin_type: NOVA.coinType, symbol: "NOVA", icon_url: null } }, amount: "2", pill: { coin: "SUI" } } as unknown as Parameters<typeof correctPaid>[0];
  const digest = "c".repeat(44);
  const receipt = { id: "quick-buy:change", coin: NOVA, side: "buy", digest, paid: "2 SUI" } as const;
  showTradeReceipt({ ...receipt, status: "pending" });
  await waitFor(() => says("Buying NOVA for 2 SUI"), "the sent buy");
  correctPaid(buy, digest, "1.25 SUI");
  await waitFor(() => says("Bought NOVA for 1.25 SUI"), "what was paid");
  showTradeReceipt({ ...receipt, status: "confirmed" });
  await waitFor(() => says("Bought NOVA for 1.25 SUI") && !says("2 SUI"), "still what was paid");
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

test("a result that is never drawn still lets the button go", async (t) => {
  await act(async () => root.render(null));
  t.after(async () => act(async () => root.render(<ToastProvider>{null}</ToastProvider>)));
  let shown = 0;
  showTradeReceipt({ id: "quick-buy:gone", coin: NOVA, side: "buy", status: "confirmed", digest: null, paid: "2 SUI", onShown: () => { shown += 1; } });
  await waitFor(() => shown === 1, "the button may let go", 3_000);
});
