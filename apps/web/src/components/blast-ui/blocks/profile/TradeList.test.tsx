import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { TradeRow } from "./trade-rows.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeList } = await import("./TradeList.tsx");

test("a trade left open goes with its wallet, and stays gone when the wallet returns", async (t) => {
  const [a, b] = ["0x" + "a".repeat(64), "0x" + "b".repeat(64)];
  const trade: TradeRow = { id: "1", digest: "B".repeat(44), at: 1000, wallet: a, side: "Bought", coin: { type: a + "::kite::KITE", symbol: "KITE", icon: null } };
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const show = (rows: TradeRow[], wallets: string[]) => act(async () => root.render(<TradeList nowMs={2000} rows={rows} wallets={wallets} />));
  await show([trade], [a, b]);
  await act(async () => host.querySelector<HTMLElement>('[data-slot="data-row"] button')!.click());
  await waitFor(() => document.querySelector('[role="dialog"]'), "the open trade");
  await show([], [b]);
  await waitFor(() => !document.querySelector('[role="dialog"]') || null, "the trade to leave");
  assert.doesNotMatch(document.body.textContent!, /0xaaaa/);
  await show([trade], [a, b]);
  assert.equal(document.querySelector('[role="dialog"]'), null);
});
