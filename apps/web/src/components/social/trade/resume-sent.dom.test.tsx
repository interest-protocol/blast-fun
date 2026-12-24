import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import { batchWorld, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { resumeSentTrades } = await import("./resume-sent.ts");
const { adoptSentTrades } = await import("./sent-trades.ts");

const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");

test("trades sent before a reload say how they ended, each on its own coin, and once", async (t) => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<ToastProvider>{null}</ToastProvider>));
  t.after(async () => act(async () => root.unmount()));
  const wallet = normalizeSuiAddress("0xf1");
  const [landed, stopped] = ["A".repeat(43), "B".repeat(43)];
  const coin = (side: "buy" | "sell", symbol: string) => ({ side, coin: fixtureCoinType(symbol), symbol, amount: side === "buy" ? "1 SUI" : "25%" });
  window.localStorage.setItem(`blast:sent-trades:${wallet}`, JSON.stringify([
    { digest: landed, sentAt: Date.now(), coins: [coin("buy", "MOON"), coin("sell", "NOVA")], objects: [] },
    { digest: stopped, sentAt: Date.now(), coins: [coin("buy", "KITE")], objects: [] },
  ]));
  const world = batchWorld(wallet);
  world.outcome = (digest) => digest === landed ? RAN_WELL : stoppedAt(0);
  const kit = { batch: async () => world.deps };
  await act(async () => { await Promise.all([resumeSentTrades(kit), resumeSentTrades(kit)]); });
  await waitFor(() => /Bought MOON for 1 SUI/.test(words()) && /Sold NOVA/.test(words()) && /KITE not bought\. It failed on Sui/.test(words()), "every coin's end");
  assert.deepEqual([world.moved, world.requests, world.signed], [2, [], []], "nothing is built or signed again");
  assert.equal(window.localStorage.getItem(`blast:sent-trades:${wallet}`), null);
  assert.deepEqual(adoptSentTrades(wallet), []);
});
