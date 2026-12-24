import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { Page } from "playwright-core";
import type { ReactNode } from "react";

import { installTestDom, waitFor } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

const { document, window } = installTestDom();
const phone = (media: string) => ({ media, matches: media.includes("max-width: 760px"), addEventListener() {}, removeEventListener() {} });
Object.assign(window, { matchMedia: phone });
Object.assign(globalThis, { matchMedia: phone });

// Next's bundler unwraps the picture component; here a plain one of the same size stands in.
const picture = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))}; export default ({ unoptimized, ...props }) => createElement("img", props);`;
registerHooks({ resolve: (specifier, context, next) => specifier === "next/image"
  ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(picture)}` } : next(specifier, context) });

const { act, useContext, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const noop = () => {};

/**
 * Every page the phone's Profile menu opens, windows with a line under their title, one with an action on the right,
 * a step that draws its own head, the coin page's trade sheet, which is the older `Sheet`, and Withdraw from an empty
 * form to one ready to send.
 */
async function loadSheets() {
  const [appearance, audio, controls, display, quickBuy, status, sheet, kitWindow, health, swap, review, button, bridge, trade, wallet, flow] = await Promise.all([
    import("../src/components/blast-ui/Appearance.tsx"),
    import("../src/components/blast-ui/AudioMenu.tsx"),
    import("../src/components/blast-ui/controls.ts"),
    import("../src/components/blast-ui/blocks/home/Display.tsx"),
    import("../src/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx"),
    import("../src/components/blast-ui/ServiceStatus.tsx"),
    import("../src/components/blast-ui/kit/KitSheet.tsx"),
    import("../src/components/blast-ui/kit/KitWindow.tsx"),
    import("../src/components/blast-ui/example-service-health.ts"),
    import("../src/components/blast-ui/blocks/home/swap/SwapDialog.module.css"),
    import("../src/components/blast-ui/blocks/vesting/CreationReview.module.css"),
    import("../src/components/blast-ui/kit/KitButton.tsx"),
    import("../src/components/blast-ui/blocks/home/bridge/example-bridge.tsx"),
    import("../src/components/launchpad/trade/TradeSheet.tsx"),
    import("../src/components/blast-ui/blocks/home/wallet/example-wallet.tsx"),
    import("../src/components/blast-ui/blocks/home/wallet/PhoneWalletFlowSheet.tsx"),
  ]);
  const { HomeAppearanceMenu } = controls;
  const { KitWindow, KitWindowPopup } = kitWindow;
  function OpenTheme() {
    const open = useContext(HomeAppearanceMenu);
    useEffect(() => open?.("theme", noop), [open]);
    return null;
  }
  return {
    "Quick buy": <quickBuy.PhoneQuickBuySheet amount="2" balances={{ SUI: "18.4", USDC: "250" }} coin="SUI" low={false} note={null} onAmount={noop} onCoin={noop} onOpenChange={noop} open presets={[]} receipt={{ each: "$7.12", left: "9" }} />,
    Display: <display.DisplayMenu settings={{ open: true, setOpen: noop, focus: false, setFocus: noop }} />,
    Theme: <appearance.HomeAppearance><OpenTheme /></appearance.HomeAppearance>,
    Sound: <audio.AudioMenu profile={{ open: true, onOpenChange: noop, onBack: noop, trigger: { current: null } }} />,
    Status: <sheet.KitSheet open><sheet.KitSheetPopup>
      <sheet.KitSheetHeader icon={<status.StatusIcon pending={health.online.pending} tone={health.online.tone} />} onBack={noop} title="Service status" /><status.StatusDetails status={health.online} />
    </sheet.KitSheetPopup></sheet.KitSheet>,
    Swap: <KitWindow open><KitWindowPopup className={swap.default.dialog} sub="$0.0042 +2.9%" title="Swap">Pay</KitWindowPopup></KitWindow>,
    Review: <KitWindow open><KitWindowPopup className={review.default.modal} sub="Nothing leaves yet" title="Review">Schedule</KitWindowPopup></KitWindow>,
    Overlays: <sheet.KitSheet open><sheet.KitSheetPopup>
      <sheet.KitSheetHeader end={<button.KitButton size="lg" variant="text">Info</button.KitButton>} title="Overlays" />Rows
    </sheet.KitSheetPopup></sheet.KitSheet>,
    "Bridge coins": <flow.PhoneWalletFlowSheet activeWallet={null} onOpenChange={noop} open tab="bridge">
      <bridge.BridgeDemoExample frame="bare" start={{ pick: "ext" }} />
    </flow.PhoneWalletFlowSheet>,
    Trade: <trade.TradeSheet onClose={noop} open title="Trade">Amount</trade.TradeSheet>,
    "Withdraw empty": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="form" />,
    "Withdraw cut address": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="address" />,
    "Withdraw lookup": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="lookup" />,
    "Withdraw name": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="name" />,
    Withdraw: <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="ready" />,
  };
}

/** What each head offers: Close, one way back, or both on a step inside a window. */
const BUTTONS: Readonly<Record<string, readonly string[]>> = {
  "Quick buy": ["Back", "Close"], Theme: ["Back", "Close"], Sound: ["Back", "Close"], Status: ["Back", "Close"],
  Display: ["Close"], Swap: ["Close"], Review: ["Close"], Overlays: ["Close"], Trade: ["Close"],
  "Bridge coins": ["Back"], Withdraw: ["Back"],
  "Withdraw empty": ["Back"], "Withdraw cut address": ["Back"], "Withdraw lookup": ["Back"], "Withdraw name": ["Back"],
};

/** The sheet's markup once open. `keyboard` is the height a software keyboard leaves of the screen. */
async function draw(sheet: ReactNode, keyboard?: number) {
  const visualViewport = keyboard && { offsetTop: 0, height: keyboard, addEventListener() {}, removeEventListener() {} };
  Object.assign(window, { visualViewport });
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  await act(async () => root.render(sheet));
  const html = document.querySelector('[role="dialog"]')!.parentElement!.outerHTML.replaceAll(/ data-starting-style=""/g, "");
  await act(async () => root.unmount());
  mount.remove();
  return html;
}

test("every phone sheet has its handle, title and buttons in one place, and Withdraw stays above the keyboard", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: sheets, styles } = await withStyles(loadSheets);
  const drawn = new Map<string, string>();
  for (const [name, sheet] of Object.entries(sheets)) drawn.set(name, await draw(sheet));
  const page = await browser.newPage({ hasTouch: true, isMobile: true });
  for (const [width, height, keyboard] of [[390, 844, 400], [320, 560, 270]] as const) {
    const typing = await draw(sheets.Withdraw, keyboard);
    await page.setViewportSize({ width, height });
    for (const css of cssOrders(styles)) {
      const sends = new Map<string, Awaited<ReturnType<typeof readSend>>>();
      for (const [name, html] of drawn) {
        await showMarkup(page, html, css);
        // The middles, from the sheet's top: the handle at 8 px, then 24 px to a 36 px row.
        assert.deepEqual(await readHead(page), {
          handle: 11, title: 42,
          buttons: BUTTONS[name]!.map(button => ({ button, y: 42, side: button === "Back" ? 12 : 16, answers: true })),
        }, `${name} at ${width} px`);
        if (name.startsWith("Withdraw")) sends.set(name, await readSend(page));
      }
      const ready = sends.get("Withdraw")!;
      assert.deepEqual([ready.address, ready.lines, ready.cut], [66, 2, false], `the whole address stands above Withdraw at ${width} px`);
      for (const [name, { sheet, button }] of sends) {
        assert.deepEqual({ sheet, button }, { sheet: ready.sheet, button: ready.button }, `${name}: nothing moves on the way to a ready Withdraw at ${width} px`);
      }
      await showMarkup(page, typing, css);
      const { field, dock, button } = await readWithdraw(page);
      assert.ok(field <= dock, `the address stays above Withdraw at ${width} px: ${field} over ${dock}`);
      assert.ok(button < keyboard, `Withdraw stays above the keyboard at ${width} px: ${button} of ${keyboard}`);
    }
  }
});

test("Deposit opens at its title while the address is still being read", async () => {
  const { PhoneWalletFlowSheet } = await import("../src/components/blast-ui/blocks/home/wallet/PhoneWalletFlowSheet.tsx");
  const { WalletDeposit } = await import("../src/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx");
  const mount = document.body.appendChild(document.createElement("div"));
  mount.dataset.blastUi = "";
  const root = createRoot(mount);
  await act(async () => root.render(
    <PhoneWalletFlowSheet activeWallet={null} done onOpenChange={noop} open tab="deposit">
      <WalletDeposit address={null} onBridge={noop} qr={null} />
    </PhoneWalletFlowSheet>,
  ));
  const focused = await waitFor(() => document.activeElement?.closest("button"), "a button in the sheet takes focus", 5_000);
  assert.equal(focused.getAttribute("aria-label"), "Back to wallet");
  await act(async () => root.unmount());
  mount.remove();
});

/** Where the sheet and Withdraw's button start, and the address above it: its characters, its lines, and whether it runs out of the sheet. */
function readSend(page: Page) {
  return page.evaluate(() => {
    const address = document.querySelector<HTMLElement>("[data-ws-dock] > p > span");
    return {
      sheet: document.querySelector('[role="dialog"]')!.getBoundingClientRect().top,
      button: document.querySelector("[data-ws-dock] button")!.getBoundingClientRect().top,
      address: address?.textContent.length ?? 0,
      lines: address ? address.offsetHeight / 20 : 0,
      cut: address ? address.scrollWidth > address.clientWidth : false,
    };
  });
}

/** With the address scrolled into view: where it ends, where Withdraw's part starts, and where its button ends. */
function readWithdraw(page: Page) {
  return page.evaluate(() => {
    const field = [...document.querySelectorAll<HTMLElement>('[role="dialog"] input')].at(-1)!;
    field.scrollIntoView({ block: "nearest" });
    return {
      field: field.getBoundingClientRect().bottom,
      dock: document.querySelector("[data-ws-dock]")!.getBoundingClientRect().top,
      button: document.querySelector("[data-ws-dock] button")!.getBoundingClientRect().bottom,
    };
  });
}

/** From the sheet's top to the middle of its handle, title and buttons, and whether each button answers over 44 px. */
function readHead(page: Page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('[role="dialog"]')!;
    const box = sheet.getBoundingClientRect();
    const middle = ({ top, height }: DOMRect) => Math.round(top + height / 2 - box.top);
    const grab = sheet.querySelector(".k-grab");
    const drawnGrab = getComputedStyle(sheet, "::before");
    const title = [...sheet.querySelectorAll("h2, .ws-pkt")].find(node => node.checkVisibility())!;
    const line = document.createRange();
    line.selectNodeContents([...title.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!);
    const buttons = [...sheet.querySelectorAll("button")].filter(button => /^(Back|Close)\b/.test(button.ariaLabel ?? "") && button.checkVisibility());
    return {
      handle: grab ? middle(grab.getBoundingClientRect()) : Math.round(parseFloat(drawnGrab.top) + parseFloat(drawnGrab.height) / 2),
      title: middle(line.getClientRects()[0]!),
      buttons: buttons.map((button) => {
        const { left, right, top, width, height } = button.getBoundingClientRect();
        const [x, y] = [left + width / 2, top + height / 2];
        const answers = [[-21.9, 0], [21.9, 0], [0, -21.9], [0, 21.9]].every(([dx, dy]) => document.elementFromPoint(x + dx!, y + dy!)?.closest("button") === button);
        return { button: button.ariaLabel!.split(" ")[0]!, y: middle(button.getBoundingClientRect()), side: Math.round(Math.min(left - box.left, box.right - right)), answers };
      }),
    };
  });
}
