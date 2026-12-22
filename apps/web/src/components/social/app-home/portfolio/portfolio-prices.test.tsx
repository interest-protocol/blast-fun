import assert from "node:assert/strict";
import test from "node:test";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MarketStreamHub, coinKey } = await import("#web/components/launchpad/market-stream-hub.ts");
const { usePortfolioPrices } = await import("./use-portfolio.tsx");
const SUI = coinKey(SUI_COIN_TYPE)!;

function Price({ wallet }: Readonly<{ wallet: SocialPortfolio }>) {
  const prices = usePortfolioPrices(wallet);
  return <output>{prices.has(SUI) ? String(prices.get(SUI)) : "the wallet's own read"}</output>;
}

test("a wallet price the stream stopped confirming stays cleared until the wallet is read again", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  let listener!: MarketStreamListener;
  t.mock.method(MarketStreamHub.prototype, "subscribe", (request: { listener: MarketStreamListener }) => {
    listener = request.listener;
    return { state: () => "live", ready: () => true, stop() {} };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  // Only the coin list picks the prices to follow, and SUI is always one of them.
  const read = () => ({ coins: [] }) as unknown as SocialPortfolio;
  const show = (wallet: SocialPortfolio) => act(async () => root.render(<Price wallet={wallet} />));
  const now = Date.now();
  await show(read());
  await act(async () => listener.prices?.({ checkpoint: 1, prices: [{ coin_type: SUI, usd_price: "3", as_of_ms: now, fresh_until_ms: now + 60_000 }] }));
  await act(async () => listener.state("reconnecting"));
  assert.equal(container.textContent, "3", "a short drop keeps it");
  await act(async () => listener.prices?.({ checkpoint: 1, prices: [], lapsed: [SUI] }));
  assert.equal(container.textContent, "null");
  await show(read());
  assert.equal(container.textContent, "the wallet's own read");
  await act(async () => listener.prices?.({ checkpoint: 2, prices: [], removed: [SUI] }));
  await show(read());
  assert.equal(container.textContent, "null", "a new read does not undo a removal the server confirmed");
});
