import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import type { SellJob } from "./SellRunner";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { usePortfolioSales } = await import("./use-portfolio-sales.tsx");
const { saleKey, unsold } = await import("./portfolio-model");

test("a drawer sale stays reserved across Profile navigation until settlement", async () => {
  const root = createRoot(document.createElement("div"));
  let queue: ReturnType<typeof usePortfolioSales>;
  function Surface() {
    const current = usePortfolioSales();
    useLayoutEffect(() => { queue = current; });
    return null;
  }
  const route = (page: string) => act(() => root.render(<ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Surface key={page} /></ShellPortfolioProvider>));
  const owner = saleKey("account", "signer");
  const key = saleKey(owner, "coin");
  try {
    await route("header");
    const drawer = queue!;
    const closeHeader = drawer.bindOwner(owner);
    const closePage = drawer.bindOwner(owner);
    closeHeader();
    assert.equal(drawer.isOwner(owner), true);
    const closeOther = drawer.bindOwner("another signer");
    assert.equal(drawer.isOwner(owner), false);
    closeOther();
    assert.equal(drawer.isOwner(owner), true);
    await act(() => { assert.equal(drawer.reserve(key), true); });
    const job: SellJob = {
      owner, walletAddress: "signer", isCurrentViewer: () => true, id: drawer.nextId(), key: "coin",
      coin: { coin_type: "coin", symbol: "K", decimals: 0, icon_url: null }, amount: "20",
      atoms: 20n, from: "50", readAt: 100, payout: "usdc", slippageBps: 100,
    };
    await route("profile");
    assert.equal(queue!.busy.has(key), true);
    assert.equal(queue!.reserve(key), false);
    await act(() => drawer.onSettled(job, { kind: "ok", sent: true, digest: "fixture", recheck: async () => "failed" }));
    await route("header");
    await act(() => queue!.reconcile(owner, [], 101));
    const pending = queue!.pendingSale(key);
    assert.ok(pending);
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    assert.equal(queue!.pendingSale(saleKey("someone else", "coin")), undefined);
    await act(async () => { await queue!.recheckPendingSale(key, () => true, pending); });
    assert.equal(queue!.pendingSale(key), undefined);
    assert.equal(unsold("50", queue!.spent.get(key)), "50");
    await act(() => queue!.onSettled({ ...job, id: queue!.nextId() }, { kind: "ok", sent: false, digest: "second" }));
    await act(() => queue!.reconcile(owner, [], 99));
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    await act(() => queue!.reconcile(owner, [], 101));
    assert.equal(unsold("50", queue!.spent.get(key)), "50", "a later deposit of the original amount is fully available");
    await act(async () => {
      queue!.onSettled({ ...job, id: queue!.nextId() }, { kind: "ok", sent: true, digest: "third", recheck: async () => "confirmed" });
      await new Promise((resolve) => setTimeout(resolve, 2_200));
    });
    assert.equal(queue!.pendingSale(key), undefined, "a sent sale settles on its own, so the next press sells");
    closePage();
    assert.equal(drawer.isOwner(owner), false);
  } finally {
    await act(() => root.unmount());
  }
});
