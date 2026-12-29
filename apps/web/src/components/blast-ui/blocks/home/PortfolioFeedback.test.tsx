import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { WalletPage } from "./wallet/wallet-tab.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopBalance } = await import("./desktop/DesktopPortfolio.tsx");
const { LOADING_WALLET } = await import("./portfolio/loading-wallet.ts");
const { PortfolioWallet } = await import("./portfolio/PortfolioWallet.tsx");
const { SellAllForm } = await import("./portfolio/SellAllForm.tsx");
const { WalletDeposit } = await import("./wallet/WalletDeposit.tsx");
const { WalletWithdraw } = await import("./wallet/WalletWithdraw.tsx");
const { setDevicePref } = await import("../../device-prefs.ts");

const header = { value: "$44", today: null };
const tokens = { SUI: "10", USDC: "<1" };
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

test("the balance follows a controlled drawer even when a shortcut opened it", async () => {
  const { root, container, dispose } = mountHome();
  try {
    for (const open of [false, true, false]) {
      await act(async () => root.render(<DesktopBalance header={{ value: "$1", today: { text: "−<1%", dir: "down" } }} tokens={tokens} onWallet={noop} portfolio={{
        total: "$1.52", today: { dir: "down", amount: "0.42%" }, todayUsd: "$0.01", open,
        coins: [], page: null, onPage: noop, onSell: noop, onBuy: noop,
      }} />));
      const button = container.querySelector('[data-header-balance="ready"]');
      assert.equal(button?.getAttribute("aria-expanded"), String(open));
      assert.equal(button?.getAttribute("aria-label"), `Portfolio $1.52, down $0.01, 0.42% over 24 hours. SUI balance 10, USDC balance less than one. ${open ? "Close" : "Open"} portfolio.`);
    }
  } finally {
    await dispose();
  }
});

test("the desktop portfolio exposes the displayed quantity and the dollar balance", async () => {
  const { root, dispose } = mountHome();
  try {
    await act(async () => root.render(<DesktopBalance header={header} tokens={tokens} onWallet={noop} portfolio={{
      total: "$44.00", today: null, hotkey: "P", open: true,
      coins: [
        { key: "sui", symbol: "SUI", name: "Sui", value: "$4", amount: "1 SUI", gain: null },
        { key: "moon", symbol: "MOON", name: "Paper Moon", value: "$20", amount: "12 MOON", gain: null, href: "/coin/moon", buy: { label: "Buy Paper Moon" } },
        { key: "stone", symbol: "STONE", name: "Stone Cut", value: "$24", amount: "10 STONE", cost: "$13", gain: null, href: "/coin/stone" },
      ],
      page: null, onPage: noop, onSell: noop, onBuy: noop,
    }} />));
    const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "portfolio dialog", 1_000);
    assert.equal(dialog.querySelector('a[href="/coin/moon"]')?.getAttribute("aria-label"), "Paper Moon, 12 MOON, worth $20. Open coin");
    assert.equal(dialog.querySelector('a[href="/coin/stone"]')?.getAttribute("aria-label"), "Stone Cut, worth $24. Open coin");
    // Priced rows without a gain share a placeholder.
    const gains = [...dialog.querySelectorAll(".pf-g")].map((cell) => cell.textContent);
    assert.deepEqual(gains, ["—", "—", "—"]);
    // Deposit, Withdraw and Bridge sit under the total, each a labelled button.
    for (const name of ["Deposit", "Withdraw", "Bridge"]) {
      assert.ok([...dialog.querySelectorAll("button")].some((button) => button.textContent === name), `${name} in the drawer`);
    }
  } finally {
    await dispose();
  }
});

test("a held coin wears its check in the drawer, in the phone's sheet and in Sell all, in sight and aloud", async () => {
  const { root, container, dispose } = mountHome();
  try {
    const cat = { key: "cat", symbol: "CAT", name: "Paper Cat", gain: null, verifiedCommunity: true };
    const stone = { key: "stone", symbol: "STONE", name: "Stone Cut", gain: null, verified: false };
    await act(async () => root.render(<>
      <DesktopBalance header={header} tokens={tokens} onWallet={noop} portfolio={{
        total: "$44.00", today: null, open: true,
        coins: [{ ...cat, value: "$20", href: "/coin/cat" }, { ...stone, value: "$24", href: "/coin/stone" }],
        page: null, onPage: noop, onSell: noop, onBuy: noop,
      }} />
      <PortfolioWallet balances={[
        { ...cat, gain: undefined, amount: "12", usd: "$20.00", href: "/coin/cat" },
        { ...stone, gain: undefined, amount: "9", usd: null, href: "/coin/stone" },
      ]} today={null} total="$44.00" />
      <SellAllForm action={{ verb: "Sell 2 coins", onPress: noop }} facts={[]} kept={[]} loading={false} onPick={noop} sold={[cat, stone].map((coin) => ({ ...coin, logo: null, picked: true, gets: "12 SUI", note: null }))} />
    </>));
    const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "portfolio dialog", 1_000);
    const drawer = ["cat", "stone"].map((key) => dialog.querySelector(`a[href="/coin/${key}"]`));
    assert.deepEqual(drawer.map((row) => row?.getAttribute("aria-label")), ["Paper Cat, Verified community, worth $20. Open coin", "Stone Cut, worth $24. Open coin"]);
    assert.deepEqual(drawer.map((row) => row?.querySelectorAll(".k-vb").length), [1, 0]);
    const sheet = [...container.querySelectorAll(".wl-bal")];
    assert.deepEqual(sheet.map(row => row.getAttribute("href")), drawer.map(row => row?.getAttribute("href")));
    assert.deepEqual(sheet.map((row) => row.querySelector(".k-vb")?.getAttribute("aria-label") ?? null), ["Verified community", null]);
    assert.deepEqual([...container.querySelectorAll('[role="checkbox"]')].map((row) => row.querySelector(".k-vb")?.getAttribute("aria-label") ?? null), ["Verified community", null]);
  } finally {
    await dispose();
  }
});

test("phone holding links keep distinct names and targets when amounts are hidden", async () => {
  const { root, container, dispose } = mountHome();
  try {
    const balances = ["Snowball", "Snow Day"].map((name, i) => ({
      name, key: String(i), symbol: "SNOW", amount: "••••", usd: null, href: `/coin/${i}`,
    }));
    await act(async () => root.render(<PortfolioWallet balances={balances} today={null} total="••••" />));
    const links = [...container.querySelectorAll("a.wl-bal")];
    assert.deepEqual(links.map(link => link.getAttribute("href")), ["/coin/0", "/coin/1"]);
    assert.deepEqual(links.map(link => link.querySelector(".vh")?.textContent), ["Snowball", "Snow Day"]);
  } finally {
    await dispose();
  }
});

test("the portfolio button keeps the priced dollars, percentage and token balances together", async () => {
  const { root, container, dispose } = mountHome();
  const view = { page: null, onPage: noop, onSell: noop, onBuy: noop, coins: [] };
  try {
    await act(async () => root.render(<DesktopBalance header={{ value: "$226", hasUnpricedAssets: true, today: { dir: "down", text: "−1%" } }} tokens={tokens} onWallet={noop} portfolio={{
      ...view, total: "$226.77", hasUnpricedAssets: true, today: { dir: "down", amount: "1%" },
    }} />));
    const pill = container.querySelector<HTMLButtonElement>('[data-header-balance="ready"]');
    assert.equal(pill?.querySelector("[data-total]")?.textContent, "$226*");
    assert.equal(pill?.querySelector(".k-delta")?.textContent, "−1%");
    assert.equal(pill?.querySelectorAll("img").length, 2);
    assert.match(pill?.getAttribute("aria-label") ?? "", /down 1% over 24 hours\. Some assets are unpriced\./);
    await act(async () => pill?.focus());
    const tip = await waitFor(() => container.querySelector("[data-base-ui-portal] .tip"), "unpriced tooltip", 1_000);
    assert.equal(tip.textContent, "Some assets are unpriced.");
    await act(async () => root.render(<DesktopBalance header={{ value: "••••", today: null }} tokens={null} onWallet={noop} portfolio={{ ...view, total: "••••", today: null }} />));
    assert.equal(container.querySelector('[data-header-balance="ready"]')?.textContent, "••••");
  } finally {
    await dispose();
  }
});

test("an unavailable valuation keeps funding accessible and shows placeholders", async () => {
  const { root, container, dispose } = mountHome();
  let opened = false;
  try {
    await act(async () => root.render(<DesktopBalance header={{ value: null, today: null }} tokens={{ SUI: "—", USDC: "—" }} onWallet={() => { opened = true; }} portfolio={null} />));
    const pill = container.querySelector<HTMLButtonElement>('[data-header-balance="unavailable"]')!;
    assert.equal(pill.querySelector("[data-total]")?.textContent, "—");
    assert.equal(pill.getAttribute("aria-label"), "Portfolio value unavailable. 24h change unavailable. SUI balance unavailable, USDC balance unavailable. Open wallet.");
    await act(async () => pill.click());
    assert.ok(opened);
    await act(async () => root.render(<PortfolioWallet total={null} today={null} balances={[]} />));
    assert.equal(container.querySelector(".wl-v")?.textContent, "—*", "a failed read never reads as $0");
    assert.ok(container.textContent?.includes("* Portfolio value unavailable."));
  } finally {
    await dispose();
  }
});

test("a wallet without a total opens to quantities and funding actions", async () => {
  const { root, container, dispose } = mountHome();
  try {
    await act(async () => root.render(<DesktopBalance header={{ value: null, today: null }} tokens={tokens} onWallet={noop} portfolio={{
      total: null, hasUnpricedAssets: true, today: null, hotkey: "P",
      coins: [{ key: "moon", symbol: "MOON", name: "Paper Moon", value: "", amount: "12 MOON", cost: "$13", gain: null, href: "/coin/moon" }],
      page: null, onPage: noop, onSell: noop, onBuy: noop,
    }} />));
    const pill = container.querySelector<HTMLButtonElement>('[data-header-balance="ready"]');
    assert.equal(pill?.querySelector("[data-total]")?.textContent, "—");
    assert.equal(pill?.querySelector(".k-delta")?.textContent, "—%");
    assert.equal(pill?.querySelectorAll("img").length, 2);
    assert.doesNotMatch(pill?.textContent ?? "", /Portfolio/);
    await act(async () => pill?.click());
    const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "portfolio dialog", 1_000);
    assert.equal(dialog.querySelector(".big[data-base-ui-tooltip-trigger]")?.textContent, "—*", "an unknown total never reads as an empty wallet");
    assert.equal(dialog.querySelector(".pf-val")?.textContent, "12 MOON");
    assert.equal(dialog.querySelector('a[href="/coin/moon"]')?.getAttribute("aria-label"), "Paper Moon, 12 MOON. Open coin");
    assert.match(dialog.textContent!, /Deposit.*Withdraw/);
  } finally {
    await dispose();
  }
});

test("an older total says so in the pill, the drawer and the phone's sheet", async (t) => {
  const { root, container, dispose } = mountHome();
  t.after(dispose);
  const today = { dir: "up", amount: "1%" } as const;
  await act(async () => root.render(<DesktopBalance header={{ value: "$303", outdated: true, today: null }} tokens={tokens} onWallet={noop} portfolio={{
    total: "$303.26", outdated: true, today, open: true, coins: [], page: null, onPage: noop, onSell: noop, onBuy: noop,
  }} />));
  assert.equal(container.querySelector("[data-total]")?.textContent, "$303*");
  assert.match(container.querySelector("[data-header-balance]")?.getAttribute("aria-label") ?? "", /Not up to date\./);
  const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "portfolio dialog", 1_000);
  assert.equal(dialog.querySelector(".big")?.textContent, "$303.26*");
  assert.equal(dialog.querySelector(".k-delta")?.textContent, "Not up to date");
  await act(async () => root.render(<PortfolioWallet total="$303.26" outdated today={{ text: "+1%", dir: "up" }} balances={[]} />));
  assert.deepEqual([container.querySelector(".wl-v")?.textContent, container.querySelector(".wl-tot > .k-delta")?.textContent], ["$303.26*", "Not up to date"]);
});

test("the desktop portfolio marks the list busy before revealing the decorative rows", async () => {
  const { root, dispose } = mountHome();
  const view = {
    total: "$44.00", today: null, hotkey: "P", open: true,
    page: null, onPage: noop, onSell: noop, onBuy: noop,
  };
  try {
    await act(async () => root.render(<DesktopBalance header={header} tokens={tokens} onWallet={noop} portfolio={{ ...view, coins: null }} />));
    const list = await waitFor(() => document.querySelector('[aria-label="Your coins"]'), "portfolio coin list", 1_000);
    assert.equal(list.getAttribute("aria-busy"), "true");
    assert.equal(list.closest(".k-sk-visual"), null);
    assert.equal(list.querySelectorAll('li.k-sk-visual[aria-hidden="true"]').length, 3);
    await act(async () => root.render(<DesktopBalance header={header} tokens={tokens} onWallet={noop} portfolio={{ ...view, coins: [] }} />));
    assert.equal(list.hasAttribute("aria-busy"), false);
    assert.equal(list.querySelectorAll(".k-sk-visual").length, 0);
  } finally {
    await dispose();
  }
});

test("at $0 the balance opens the portfolio, and loading holds the pill's place", async () => {
  const { root, container, dispose } = mountHome();
  let deposits = 0;
  try {
    await act(async () => root.render(<DesktopBalance header={{ value: "$0", today: null }} tokens={{ SUI: "0", USDC: "0" }} onWallet={noop} portfolio={{
      total: "$0.00", today: null, hotkey: "P", empty: true, coins: [],
      page: null, onPage: (page) => { if (page === "deposit") deposits += 1; }, onSell: noop, onBuy: noop,
    }} />));
    const pill = container.querySelector<HTMLButtonElement>('[data-header-balance="empty"]');
    assert.equal(pill?.querySelector("[data-total]")?.textContent, "$0");
    await act(async () => pill?.click());
    assert.equal(deposits, 0);
    assert.ok(container.querySelector('[role="dialog"]'));
    await act(async () => root.render(<DesktopBalance header={header} tokens={tokens} loading onWallet={noop} portfolio={null} />));
    assert.ok(container.querySelector('[data-header-balance="loading"]'));
  } finally {
    await dispose();
  }
});

test("the phone wallet reserves rows until holdings arrive and opens compact when already known", async (t) => {
  const { root, container, dispose } = mountHome();
  t.after(dispose);
  const balances = [{ key: "sui", pay: "SUI" as const, symbol: "SUI", amount: "12", usd: "$44" }];
  const sheet = (pending: boolean) => <PortfolioWallet balances={balances} total="$44" today={null} holdingsPending={pending} />;
  await act(async () => root.render(sheet(true)));
  const list = container.querySelector(".wl-bals")!;
  assert.ok(list.classList.contains("reserved"));
  assert.equal(list.querySelectorAll('[aria-label="Loading wallet holdings"] .wl-bal').length, 3);
  assert.equal(list.querySelector(".wl-sym")!.textContent, "SUI");
  await act(async () => root.render(sheet(false)));
  assert.equal(list.querySelectorAll(".wl-bal").length, 1);
  assert.ok(list.classList.contains("reserved"));
  await act(async () => root.render(null));
  await act(async () => root.render(sheet(false)));
  assert.equal(container.querySelector(".wl-bals.reserved"), null);
});

test("the phone wallet loads as stand-ins, with no figure, and keeps its rows' room once they arrive", async (t) => {
  const { root, container, dispose } = mountHome();
  t.after(dispose);
  await act(async () => root.render(<PortfolioWallet {...LOADING_WALLET}><button type="button">Deposit</button></PortfolioWallet>));
  assert.equal(container.querySelector(".wl-v [role=status]")!.getAttribute("aria-label"), "Loading portfolio");
  assert.equal(container.querySelectorAll(".wl-bal").length, 5, "SUI, USDC and three coins");
  assert.doesNotMatch(container.textContent!, /unavailable|unpriced|\*/);
  assert.ok(container.querySelector("button"), "money can come in meanwhile");
  await act(async () => root.render(<PortfolioWallet balances={[{ key: "sui", pay: "SUI", symbol: "SUI", amount: "0.02", usd: "$0.06" }]} today={null} total="$0.06"><button type="button">Deposit</button></PortfolioWallet>));
  assert.equal(container.querySelector(".wl-v")!.textContent, "$0.06", "a small balance is a balance");
  assert.ok(container.querySelector(".wl-bals")!.classList.contains("reserved"));
});

test("the mobile wallet shows its 24-hour percentage and holding gain", async () => {
  const { root, container, dispose } = mountHome();
  try {
    await act(async () => root.render(
      <PortfolioWallet
        balances={[{ key: "moon", symbol: "MOON", amount: "12", usd: "$44.00", gain: { pct: "+25%", dir: "up" } }]}
        today={{ text: "+3.4%", dir: "up" }}
        total="$44.00"
      />,
    ));
    assert.match(container.textContent ?? "", /\+3\.4% 24h/);
    assert.match(container.textContent ?? "", /Gain \+25%/);
  } finally {
    await dispose();
  }
});

test("every holding row is the same two lines, whether or not it has a move or a price", async () => {
  const { root, container, dispose } = mountHome();
  try {
    await act(async () => root.render(
      <PortfolioWallet
        balances={[
          { key: "moon", symbol: "MOON", amount: "12", usd: "$44.00", gain: { pct: "+25%", dir: "up" } },
          { key: "flat", symbol: "FLAT", amount: "900", usd: "$3.10" },
          { key: "ghost", symbol: "GHOST", amount: "12,004,991", usd: null },
        ]}
        hasUnpricedAssets
        today={null}
        total="$47.10"
      />,
    ));
    assert.equal(container.querySelector(".wl-v")?.textContent, "$47.10*");
    assert.ok(container.textContent?.includes("* Some assets are unpriced."));
    const rows = [...container.querySelectorAll(".wl-bal")];
    assert.equal(rows.length, 3);
    for (const row of rows) {
      // The ticker and the balance on the left, the money on the right: two fixed lines each side,
      // so a coin with a move is exactly as tall as one without and the list never shifts.
      assert.ok(row.querySelector(".wl-id > .wl-sym"), "every row names the coin");
      assert.ok(row.querySelector(".wl-id > .wl-amt"), "every row says how much you hold");
      assert.ok(row.querySelector(".num > .wl-val"), "every row keeps its value line");
    }
    assert.equal(rows[2]?.querySelector(".wl-val")?.textContent, "");
    assert.ok(rows[2]?.querySelector(".wl-val")?.hasAttribute("data-none"));
    assert.equal(rows[1]?.querySelector(".k-delta"), null, "a coin with no gain shows no figure");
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

test("an empty Withdraw list leads to Deposit, and a search with no match leads to clearing it", async () => {
  const { root, container, dispose } = mountHome();
  let deposits = 0;
  const view = { step: "list" as const, query: "", onQuery: noop, onPick: noop, rows: [], note: "No coins yet" };
  try {
    await act(async () => root.render(<WalletWithdraw onDeposit={() => { deposits += 1; }} view={view} />));
    const buttons = () => [...container.querySelectorAll("button")].map((button) => button.textContent);
    assert.ok(buttons().includes("Deposit"), "an empty wallet offers the fix");
    const deposit = [...container.querySelectorAll("button")].find((button) => button.textContent === "Deposit");
    await act(async () => deposit?.click());
    assert.equal(deposits, 1);
    await act(async () => root.render(<WalletWithdraw onDeposit={noop} view={{ ...view, query: "zzz", note: "No coin matches. Try the ticker." }} />));
    assert.ok(buttons().includes("Clear search"));
    assert.ok(!buttons().includes("Deposit"), "a search miss offers to clear the search, not to deposit");
  } finally {
    await dispose();
  }
});

test("a sent withdrawal opens its transaction on the trader's explorer, beside Done", async () => {
  const { root, container, dispose } = mountHome();
  const digest = "9".repeat(44);
  const view = { step: "done" as const, sub: "2 SUI to pal.sui", amount: "2 SUI", to: "pal.sui", fee: "sponsored" as const, digest, onDone: noop, announce: "Sent 2 SUI." };
  try {
    setDevicePref("explorer", "suivision");
    await act(async () => root.render(<WalletWithdraw view={view} />));
    const link = container.querySelector<HTMLAnchorElement>(".ws-go > a");
    assert.equal(link?.textContent, "View transaction");
    assert.equal(link?.href, `https://suivision.xyz/txblock/${digest}`);
    assert.equal(link?.target, "_blank");
    assert.equal(link?.nextElementSibling?.textContent, "Done");
  } finally {
    await dispose();
    setDevicePref("explorer", "suiscan");
  }
});

test("going back keeps the money page's panel until its slide ends, and a page opened on the way turns it around", async () => {
  const { root, dispose } = mountHome();
  let page: WalletPage | null = "bridge";
  let lastLive: boolean | null = null;
  // Paging draws inside the press's own `act`, or the wait's: one of its own, left running, held back the next test's drawing.
  const draw = () => root.render(<DesktopBalance header={header} tokens={tokens} onWallet={noop} portfolio={{
    total: "$44.00", today: null, hotkey: "P", open: true, coins: [], page,
    onPage: (next) => { page = next; draw(); },
    // `live` is what stops a withdrawal's countdown at the Back press while the panel is still drawn,
    // so the body records it and the test asserts it rather than ignoring the argument.
    pageBody: (live) => { lastLive = live; return page ? <p data-body="">{page}</p> : null; }, onSell: noop, onBuy: noop,
  }} />);
  const press = (find: (button: HTMLButtonElement) => boolean) => act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(find)?.click();
  });
  try {
    await act(async () => draw());
    const dialog = await waitFor(() => document.querySelector('[role="dialog"]'), "portfolio dialog", 1_000);
    const layer = () => dialog.querySelector("[data-body]")?.closest("[inert]") ?? null;
    assert.ok(![...dialog.querySelectorAll("a")].some((link) => link.textContent === "All wallets"));
    assert.equal(layer(), null, "the open page takes presses");
    await press((button) => button.getAttribute("aria-label") === "Back to your coins");
    assert.equal(dialog.querySelector("[data-body]")?.textContent, "bridge", "the panel slides out with its content");
    assert.equal(lastLive, false, "Back stops the panel's work at the press, before the slide ends");
    assert.ok(layer(), "and takes no presses on the way");
    await press((button) => button.dataset.pfIo === "deposit");
    assert.equal(dialog.querySelector("[data-body]")?.textContent, "deposit", "opening a page on the way keeps it open");
    assert.equal(layer(), null);
    await press((button) => button.getAttribute("aria-label") === "Back to your coins");
    await waitFor(() => (page === null && !dialog.querySelector("[data-body]") ? dialog : null), "the panel to leave", 2_000);
    assert.equal(page, null);
    assert.equal(dialog.querySelector("[data-body]"), null, "the panel is dropped once it has left");
  } finally {
    await dispose();
  }
});

/** On 2026-12-23 S did nothing while the portfolio was open, the place a trader decides to swap from. */
test("the Swap key swaps from the open portfolio's coins, never from a money page or while typing", async () => {
  const { root, dispose } = mountHome();
  const heard: string[] = [];
  const draw = (page: "deposit" | null) => act(async () => root.render(<DesktopBalance header={header} tokens={tokens} onWallet={noop} portfolio={{
    total: "$44.00", today: null, open: true, coins: [], page, onPage: noop, onSell: noop, onBuy: noop,
    orders: <input aria-label="Amount" />, swapHotkey: "J", onSwapKey: () => heard.push("swap"), onOpenChange: () => heard.push("close"),
  }} />));
  const press = (key: string, on: string, init: KeyboardEventInit = {}) => act(async () => {
    document.querySelector(on)!.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
  const close = '[aria-label="Close portfolio"]';
  try {
    await draw("deposit");
    await press("j", close);
    await draw(null);
    await press("s", close);
    await press("j", close, { ctrlKey: true });
    await press("j", '[aria-label="Amount"]');
    assert.deepEqual(heard, []);
    await press("j", close);
    assert.deepEqual(heard, ["close", "swap"], "the drawer steps aside for the swap");
  } finally {
    await dispose();
  }
});

test("Deposit waits in its final frame, and nothing can be copied before the address is there", async () => {
  const { root, container, dispose } = mountHome();
  const address = `0x${"ab".repeat(32)}`;
  const line = () => container.querySelector(".ws-av");
  const copy = () => container.querySelector<HTMLButtonElement>("button[aria-label='Copy your Sui address']");
  const bridge = () => container.querySelector<HTMLButtonElement>(".ws-note button");
  try {
    await act(async () => root.render(<WalletDeposit address={null} onBridge={noop} qr={null} />));
    assert.equal(container.querySelector("[role=status]")?.textContent, "Loading your address");
    assert.equal(container.querySelector("[role=img]"), null);
    assert.equal(copy()?.disabled, true);
    assert.equal(bridge()?.disabled, true, "no wallet to bridge to yet");
    // The mono placeholder wraps over the same lines as an address of its length.
    assert.equal(line()?.textContent?.length, address.length);
    assert.equal(line()?.firstElementChild?.getAttribute("aria-hidden"), "true");
    const frame = () => container.querySelectorAll("[data-blast-ui] > *, .ws-addr, .ws-note").length;
    const waiting = frame();

    // A failed read says so inside the same frame.
    let retried = 0;
    await act(async () => root.render(<WalletDeposit address={null} onBridge={noop} problem={{ message: "Your wallet address isn’t ready.", onRetry: () => { retried += 1; } }} qr={null} />));
    assert.equal(frame(), waiting);
    assert.match(container.querySelector("[role=alert]")?.textContent ?? "", /isn’t ready/);
    assert.equal(line()?.textContent?.length, address.length);
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Retry")?.click());
    assert.equal(retried, 1);

    await act(async () => root.render(<WalletDeposit address={address} onBridge={noop} qr={{ d: "M0 0h1v1H0z", size: 33 }} />));
    assert.equal(line()?.textContent, address);
    assert.ok(container.querySelector("[role=img] path"));
    assert.equal(copy()?.disabled, false);
    assert.equal(bridge()?.disabled, false);
    assert.equal(container.querySelector("[role=status]")?.textContent, "Your address is ready");
  } finally {
    await dispose();
  }
});
