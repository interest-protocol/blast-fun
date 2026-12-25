import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { SellJob } from "./SellRunner";

const { document } = installTestDom();
const { act, useLayoutEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { ShellPortfolioProvider } = await import("#web/components/social/shell-portfolio-context.tsx");
const { NO_SHELL_PORTFOLIO } = await import("#web/components/social/shell-portfolio-context-model.ts");
const { usePortfolioSales } = await import("./use-portfolio-sales.tsx");
const { saleKey, unsold } = await import("./portfolio-model");
const { keepOpenTrade, leaveOpenTrade, leftOpen } = await import("#web/components/launchpad/trade/open-trade.ts");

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
  const place = { launchId: "0x1a", address: "0xb0b" };
  const left = (digest: string) => {
    keepOpenTrade(place, { digest, side: "sell", sponsored: true });
    leaveOpenTrade(digest);
    assert.equal(leftOpen(place).length, 1);
  };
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
      owner, walletAddress: place.address, launchId: place.launchId, isCurrentViewer: () => true, id: drawer.nextId(), key: "coin",
      coin: { coin_type: "coin", symbol: "K", decimals: 0, icon_url: null }, amount: "20",
      atoms: 20n, from: "50", readAt: 100, payout: "usdc", slippageBps: 100, show: () => {}, toast: "press",
    };
    await route("profile");
    assert.equal(queue!.busy.has(key), true);
    assert.equal(queue!.reserve(key), false);
    left("fixture");
    await act(() => drawer.onSettled(job, { kind: "ok", sent: true, digest: "fixture", recheck: async () => "failed" }));
    await route("header");
    await act(() => queue!.reconcile(owner, [], 101));
    const pending = queue!.pendingSale(key);
    assert.ok(pending);
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    assert.equal(queue!.pendingSale(saleKey("someone else", "coin")), undefined);
    await act(async () => { await queue!.recheckPendingSale(key, () => true, pending); });
    assert.equal(queue!.pendingSale(key), undefined);
    assert.deepEqual(leftOpen(place), [], "the coin's page does not say it again");
    assert.equal(unsold("50", queue!.spent.get(key)), "50");
    await act(() => queue!.onSettled({ ...job, id: queue!.nextId() }, { kind: "ok", sent: false, digest: "second" }));
    await act(() => queue!.reconcile(owner, [], 99));
    assert.equal(unsold("50", queue!.spent.get(key)), "30");
    await act(() => queue!.reconcile(owner, [], 101));
    assert.equal(unsold("50", queue!.spent.get(key)), "50", "a later deposit of the original amount is fully available");
    await act(() => queue!.onSettled({ ...job, id: queue!.nextId() }, { kind: "ok", sent: true, digest: "third", recheck: async () => "confirmed" }));
    await waitFor(() => queue!.pendingSale(key) === undefined, "a sent sale settles on its own, so the next press sells");
    closePage();
    assert.equal(drawer.isOwner(owner), false);
  } finally {
    await act(() => root.unmount());
  }
});

test("a sold coin's button stays busy until the result is on the page, for every way a sale can end", async () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  let queue!: ReturnType<typeof usePortfolioSales>;
  let atRelease: string | undefined;
  const words = () => [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => (toast.textContent ?? "").replace(/\s+/g, " ")).join(" / ");
  const owner = saleKey("account", "signer");
  const key = saleKey(owner, "coin");
  function Surface() {
    const current = usePortfolioSales();
    const busy = current.busy.has(key);
    useLayoutEffect(() => { queue = current; });
    useLayoutEffect(() => { if (!busy) atRelease ??= words(); }, [busy]);
    return null;
  }
  await act(async () => root.render(<ToastProvider><ShellPortfolioProvider value={NO_SHELL_PORTFOLIO}><Surface /></ShellPortfolioProvider></ToastProvider>));
  queue.bindOwner(owner);
  const job: SellJob = {
    owner, walletAddress: "signer", isCurrentViewer: () => true, id: 1, key: "coin",
    coin: { coin_type: "coin", symbol: "NOVA", decimals: 9, icon_url: null }, amount: "1180.134040434",
    atoms: 1_180_134_040_434n, from: "5000000000000", readAt: 100, payout: "usdc", slippageBps: 100, show: (...said) => { shown.push(said); }, toast: "press",
  };
  const shown: unknown[][] = [];
  const ends = [
    [{ kind: "ok", sent: false, digest: "b".repeat(44), received: "1.2 USDC" }, /Sold 1,180\.13 NOVA/],
    [{ kind: "failed", message: "Nothing was sent. Try again." }, /not sold\. Nothing was sent/],
    [{ kind: "cancelled", message: "You said no in your wallet." }, /You said no/],
    [{ kind: "fallback" }, /NOVA not sold\. Open the coin to sell it/],
  ] as const;
  try {
    for (const [outcome, says] of ends) {
      await act(async () => { assert.equal(queue.reserve(key), true); });
      atRelease = undefined;
      await act(async () => queue.onSettled({ ...job, id: queue.nextId() }, outcome));
      await waitFor(() => !queue.busy.has(key), "the button lets go");
      assert.match(atRelease ?? "", says);
    }
    assert.deepEqual(shown[0], ["confirmed", undefined, "1.2 USDC"], "the coin says what it brought in");
    let ended = false;
    await act(async () => {
      queue.reserve(key);
      queue.onSettled({ ...job, id: queue.nextId(), show: () => { ended = true; } }, { kind: "fallback" });
      assert.equal(queue.reserve(key), true, "the lock itself waits for no message");
    });
    await waitFor(() => ended, "the first sale's message");
    assert.ok(queue.busy.has(key), "the first sale's end leaves a newer sale's button busy");
  } finally {
    await act(async () => root.unmount());
  }
});
