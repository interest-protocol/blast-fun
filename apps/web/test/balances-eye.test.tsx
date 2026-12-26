import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { Page } from "playwright-core";
import type { ReactNode } from "react";

import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import { installTestDom } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

const { document } = installTestDom();

// Next's bundler unwraps the picture component; here a plain one of the same size stands in.
const picture = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))}; export default ({ unoptimized, ...props }) => createElement("img", props);`;
registerHooks({ resolve: (specifier, context, next) => specifier === "next/image"
  ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(picture)}` } : next(specifier, context) });

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const noop = () => {};

const COIN = {
  coin_type: "0xabc::stone::STONE", symbol: "STONE", name: "Stone Cut", decimals: 6, balance: "1000000000",
  value_usd: "1234567.89", basis_usd: "800.00", basis_complete: true, pnl_usd: "200.00", pnl_multiple: "1.25",
} as PortfolioCoin;

/** Every line a wallet can have under its total: the day's move, the unpriced note, presale funds, orders and coins. */
const wallet = (total: number): Extract<PortfolioSummaryState, { status: "ready" }> => ({
  status: "ready",
  summary: {
    total_usd: null, known_value_usd: total, unpriced_assets: true, today: { usd: -96.4, pct: -0.6 },
    breakdown: { coins: null, committed: 850, claimable: null }, known_breakdown: { coins: total, committed: 850, claimable: 0 },
    wallet: { sui: { units: 10, usd: 30 }, usdc: { units: 5, usd: 5 } },
  },
});

/** The sheet's markup once open. */
async function draw(sheet: ReactNode) {
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  await act(async () => root.render(sheet));
  const html = document.querySelector('[role="dialog"]')!.parentElement!.outerHTML.replaceAll(/ data-starting-style=""/g, "");
  await act(async () => root.unmount());
  mount.remove();
  return html;
}

/** Where the eye and every button and row stand, whether the total and the eye keep apart, and whether the eye answers over 44 px. */
function read(page: Page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('[role="dialog"]')!;
    const box = sheet.getBoundingClientRect();
    const eye = [...sheet.querySelectorAll("button")].find(button => / balances$/.test(button.ariaLabel ?? ""))!;
    const { left, top, width, height } = eye.getBoundingClientRect();
    const [x, y] = [left + width / 2, top + height / 2];
    const total = sheet.querySelector(".wl-v, .num")!.getBoundingClientRect();
    return {
      move: Math.round(sheet.querySelector(".k-delta")!.getBoundingClientRect().left),
      stands: [...sheet.querySelectorAll("button, li, .wl-bal")].filter(each => each.checkVisibility())
        .map(each => [each === eye ? "eye" : each.tagName, Math.round(each.getBoundingClientRect().top), Math.round(each.getBoundingClientRect().left)]),
      room: total.right <= left && total.left >= box.left && left + width <= box.right,
      answers: [[-21.9, 0], [21.9, 0], [0, -21.9], [0, 21.9]].every(([dx, dy]) => document.elementFromPoint(x + dx!, y + dy!)?.closest("button") === eye),
    };
  });
}

/** The phone's wallet sheet and the desktop's drawer, each with every amount shown or hidden. */
async function loadSheets() {
  const { PhoneWalletSheet } = await import("../src/components/blast-ui/blocks/home/wallet/PhoneWalletSheet.tsx");
  const { DesktopBalance } = await import("../src/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx");
  const { balanceFigures, portfolioCoinOf } = await import("../src/components/social/app-home/desktop/desktop-home-model.ts");
  const { presaleFundsNote, walletBalances } = await import("../src/components/social/app-home/portfolio/portfolio-model.ts");
  const { portfolioOrders } = await import("../src/components/social/app-home/portfolio/use-portfolio.tsx");
  const view = (total: number, hidden: boolean) => {
    const figures = balanceFigures(wallet(total), hidden)!;
    return { ...figures, orders: portfolioOrders(true, "0xa", true), presaleFunds: presaleFundsNote(wallet(total), hidden) };
  };
  return {
    phone(total: number, hidden: boolean) {
      const { today, ...rest } = view(total, hidden);
      return <PhoneWalletSheet onSwap={() => {}} onAction={noop} onOpenChange={noop} open wallet={{
        ...rest, today: today && { text: today.amount, dir: today.dir }, balances: walletBalances(wallet(total).summary, [COIN], hidden),
      }} />;
    },
    desktop: (total: number, hidden: boolean) => <DesktopBalance header={{ value: "$1", today: null }} onWallet={noop} tokens={null} portfolio={{
      ...view(total, hidden), coins: [portfolioCoinOf(COIN, hidden)], open: true, page: null, onPage: noop, onSell: noop, onBuy: noop,
    }} />,
  };
}

test("hiding balances moves nothing in the portfolio, on a phone or a desktop, and the eye always has its room", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { phone, desktop }, styles } = await withStyles(loadSheets);
  const touch = await browser.newPage({ hasTouch: true, isMobile: true });
  const mouse = await browser.newPage();
  const screens = [[touch, phone, 320, 560], [touch, phone, 390, 844], [mouse, desktop, 1280, 800]] as const;
  for (const [page, sheet, width, height] of screens) for (const total of [44, 14_251.95, 12_345_678.9]) {
    await page.setViewportSize({ width, height });
    const [shown, hidden] = [await draw(sheet(total, false)), await draw(sheet(total, true))];
    for (const css of cssOrders(styles)) {
      await showMarkup(page, shown, css);
      const before = await read(page);
      await showMarkup(page, hidden, css);
      const at = `$${total} at ${width} px`;
      const after = await read(page);
      assert.deepEqual({ ...after, move: before.move }, before, `every button and row stays, ${at}`);
      // The phone centres the move under the total. In the drawer it stands beside the total, which keeps a width of its own.
      assert.ok(page === touch || total > 100_000 || after.move === before.move, `the 24h move stays beside the total, ${at}`);
      assert.ok(before.room, `the total and the eye fit side by side, ${at}`);
      if (page === touch) assert.ok(before.answers, `44 px to press, ${at}`);
    }
  }
});
