import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { SellJob } from "./SellRunner";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PortfolioSales, usePortfolioSales } = await import("./PortfolioSales");
const { saleKey, unsold } = await import("./portfolio-model");

test("a drawer sale stays reserved across Profile navigation until settlement", async () => {
  const root = createRoot(document.createElement("div"));
  let queue: ReturnType<typeof usePortfolioSales>;
  function Surface() {
    const current = usePortfolioSales();
    useLayoutEffect(() => { queue = current; });
    return null;
  }
  const route = (page: string) => act(() => root.render(<PortfolioSales><Surface key={page} /></PortfolioSales>));
  const owner = saleKey("account", "signer");
  const key = saleKey(owner, "coin");
  try {
    await route("header");
    const drawer = queue!;
    await act(() => { assert.equal(drawer.reserve(key), true); });
    const job: SellJob = {
      owner, walletAddress: "signer", isCurrentViewer: () => true, id: drawer.nextId(), key: "coin",
      coin: { coin_type: "coin", symbol: "K", decimals: 0, icon_url: null }, amount: "20",
      atoms: 20n, from: "50", payout: "usdc", slippageBps: 100,
    };
    await route("profile");
    assert.equal(queue!.busy.has(key), true);
    assert.equal(queue!.reserve(key), false);
    await act(() => drawer.onSettled(job, { kind: "ok", sent: true, digest: "fixture", recheck: async () => "failed" }));
    await route("header");
    const pending = queue!.pendingSale(key);
    assert.ok(pending);
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    assert.equal(queue!.pendingSale(saleKey("someone else", "coin")), undefined);
    await act(async () => { await queue!.recheckPendingSale(key, () => true, pending); });
    assert.equal(queue!.pendingSale(key), undefined);
    assert.equal(unsold("50", queue!.spent.get(key)), "50");
  } finally {
    await act(() => root.unmount());
  }
});
