import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopPortfolio } = await import("./desktop/DesktopPortfolio.tsx");
const { PortfolioWallet } = await import("./portfolio/PortfolioWallet.tsx");
const { WalletWithdraw } = await import("./wallet/WalletWithdraw.tsx");

const PARTIAL = "Total excludes 2 coins without a price.";
const noop = () => {};

function mountHome() {
  const container = document.createElement("div");
  container.dataset.blastUi = "";
  document.body.append(container);
  const root = createRoot(container);
  return {
    container,
    root,
    async dispose() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("the desktop portfolio exposes the displayed quantity and a visible partial-total explanation", async () => {
  const { root, container, dispose } = mountHome();
  try {
    await act(async () => root.render(<DesktopPortfolio portfolio={{
      total: "$44.00", partial: PARTIAL, today: null, hotkey: "P", open: true,
      coins: [
        { key: "moon", symbol: "MOON", name: "Paper Moon", value: "$20", amount: "12 MOON", gain: null, href: "/coin/moon" },
        { key: "stone", symbol: "STONE", name: "Stone Cut", value: "$24", amount: "10 STONE", cost: "$13", gain: null, href: "/coin/stone" },
      ],
      profileHref: "/profile/test", onDeposit: noop, onWithdraw: noop, onBridge: noop, onSell: noop, onBuy: noop,
    }}>{(left) => left}</DesktopPortfolio>));
    const dialog = await waitFor(() => container.querySelector('[role="dialog"]'), "portfolio dialog", 1_000);
    assert.equal(dialog.querySelector('a[href="/coin/moon"]')?.getAttribute("aria-label"), "Paper Moon, 12 MOON, worth $20. Open coin");
    assert.equal(dialog.querySelector('a[href="/coin/stone"]')?.getAttribute("aria-label"), "Stone Cut, worth $24. Open coin");
    assert.ok([...dialog.querySelectorAll("p")].some((paragraph) => !paragraph.closest(".vh, [aria-hidden=true]") && paragraph.textContent === PARTIAL));
  } finally {
    await dispose();
  }
});

test("the desktop portfolio marks the list busy before revealing the decorative rows", async () => {
  const { root, container, dispose } = mountHome();
  const view = {
    total: "$44.00", today: null, hotkey: "P", open: true, profileHref: "/profile/test",
    onDeposit: noop, onWithdraw: noop, onBridge: noop, onSell: noop, onBuy: noop,
  };
  try {
    await act(async () => root.render(<DesktopPortfolio portfolio={{ ...view, coins: null }}>{(left) => left}</DesktopPortfolio>));
    const list = await waitFor(() => container.querySelector('[aria-label="Your coins"]'), "portfolio coin list", 1_000);
    assert.equal(list.getAttribute("aria-busy"), "true");
    assert.equal(list.closest(".k-sk-visual"), null);
    assert.equal(list.querySelectorAll('li.k-sk-visual[aria-hidden="true"]').length, 3);
    await act(async () => root.render(<DesktopPortfolio portfolio={{ ...view, coins: [] }}>{(left) => left}</DesktopPortfolio>));
    assert.equal(list.hasAttribute("aria-busy"), false);
    assert.equal(list.querySelectorAll(".k-sk-visual").length, 0);
  } finally {
    await dispose();
  }
});

test("the mobile wallet shows which assets are excluded from a partial total", async () => {
  const { root, container, dispose } = mountHome();
  try {
    await act(async () => root.render(<PortfolioWallet total="$44.00" today={null} partial={PARTIAL} balances={[]} profileHref="/profile/test" />));
    assert.ok([...container.querySelectorAll("p")].some((paragraph) => !paragraph.closest(".vh, [aria-hidden=true]") && paragraph.textContent === PARTIAL));
  } finally {
    await dispose();
  }
});

test("the Withdraw status announces loading and clears once the wallet list is ready", async () => {
  const { root, container, dispose } = mountHome();
  const view = { step: "list" as const, query: "", onQuery: noop, onPick: noop, note: null };
  try {
    await act(async () => root.render(<WalletWithdraw view={{ ...view, rows: null }} />));
    const status = container.querySelector('[role="status"]');
    assert.equal(status?.textContent, "Loading your coins");
    const placeholder = container.querySelector('[aria-label="Your coins"][aria-busy="true"]');
    const delayed = placeholder?.closest(".k-sk-visual");
    assert.ok(delayed, "the visual placeholder waits for the shared reveal delay");
    assert.equal(status?.closest(".k-sk-visual"), null, "the live status is immediate");
    await act(async () => root.render(<WalletWithdraw view={{ ...view, rows: [] }} />));
    assert.equal(container.querySelector('[role="status"]'), status);
    assert.equal(status?.textContent, "");
    assert.equal(delayed.isConnected, false, "fast reads remove the placeholder without revealing it");
  } finally {
    await dispose();
  }
});
