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

test("an open trade says its dollars once: to the cent when the headline shortens them, never with a chain's decimals", async (t) => {
  const wallet = "0x" + "a".repeat(64);
  const coin = { type: wallet + "::kite::KITE", symbol: "KITE", icon: null };
  const trade = (usd_value: string | null): TradeRow => ({
    id: String(usd_value), digest: "B".repeat(44), at: 1000, wallet, side: "Sold", coin,
    fill: { id: "1", kind: "trade_sell", digest: "B".repeat(44), timestamp_ms: "1000", coin_type: coin.type, symbol: "KITE", coin_atoms: "10", decimals: 0,
      quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "1000000000", usd_value, venue: null, settlement: "wallet" } as TradeRow["fill"],
  });
  const host = document.body.appendChild(document.createElement("div"));
  host.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const opened = async (usd: string | null) => {
    await act(async () => root.render(<TradeList key={String(usd)} nowMs={2000} rows={[trade(usd)]} wallets={[wallet]} />));
    await act(async () => host.querySelector<HTMLElement>('[data-slot="data-row"] button')!.click());
    return (await waitFor(() => document.querySelector('[role="dialog"]'), "the open trade"))!.textContent!;
  };
  const small = await opened("664.684044179997780000");
  assert.match(small, /\$664\.68/);
  assert.doesNotMatch(small, /Worth then|664\.684/);
  // Rounded from the exact figure: a float reads 1250.685 and says $1,250.69.
  assert.match(await opened("1250.684999999999990000"), /Worth then\$1,250\.68(?!\d)/);
  assert.doesNotMatch(await opened("999.999999999999990000"), /Worth then/);
  assert.match(await opened(null), /Worth thenNo price at the time/);
});
