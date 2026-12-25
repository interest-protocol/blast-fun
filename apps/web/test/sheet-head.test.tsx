import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { Page } from "playwright-core";
import type { ReactNode } from "react";

import type { WithdrawDemo } from "../src/components/blast-ui/blocks/home/wallet/example-wallet.tsx";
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
const SENDER = `0x${"7a3f".repeat(16)}`;

/**
 * Every page the phone's Profile menu opens, windows with a line under their title, one with an action on the right,
 * a step that draws its own head, the coin page's trade sheet, which is the older `Sheet`, and Withdraw from an empty
 * form to one ready to send. On a desktop the same Withdraw stands in the portfolio drawer and in the wallet dialog.
 */
async function loadSheets() {
  const [appearance, audio, controls, display, quickBuy, status, sheet, kitWindow, health, swap, review, button, bridge, trade, wallet, flow, portfolio] = await Promise.all([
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
    import("../src/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx"),
  ]);
  const { HomeAppearanceMenu } = controls;
  const { KitWindow, KitWindowPopup } = kitWindow;
  function OpenTheme() {
    const open = useContext(HomeAppearanceMenu);
    useEffect(() => open?.("theme", noop), [open]);
    return null;
  }
  const drawer = (withdraw: WithdrawDemo) => (
    <portfolio.DesktopBalance header={{ value: "$448", today: null }} onWallet={noop} tokens={{ SUI: "140", USDC: "0" }} portfolio={{
      total: "$448.32", today: null, open: true, coins: [], page: "withdraw", onPage: noop, onSell: noop, onBuy: noop,
      pageBody: () => <wallet.WalletPanelExample from={{ name: "Main", address: SENDER }} onBridge={noop} tab="withdraw" withdraw={withdraw} />,
    }} />
  );
  const desktop = {
    "portfolio drawer": drawer,
    "wallet dialog": (withdraw: WithdrawDemo) => <wallet.WalletDialogExample tab="withdraw" withdraw={withdraw} />,
  };
  const phones = {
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
  const bridging = (frame: "desktop" | "phone", amount: string) => <bridge.BridgeDemoExample frame={frame} start={{ amount, wallet: { name: "MetaMask", family: "evm", net: "base" } }} />;
  return { phones, desktop, bridging };
}

const load = () => withStyles(loadSheets);
let loaded: ReturnType<typeof load> | undefined;
/** Both layout tests draw from one load: a module gives its sheet up once. */
const styledSheets = () => (loaded ??= load());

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
  const { parts: { phones: sheets }, styles } = await styledSheets();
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

/** On 2026-12-24 a 550 px high window left the drawer's Withdraw 30 px under its edge, with nothing to say so. */
test("a short desktop window keeps Withdraw, its reason and the whole address in view", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { desktop }, styles } = await styledSheets();
  const page = await browser.newPage();
  for (const [panel, show] of Object.entries(desktop)) {
    const [empty, wrong, ready] = [await draw(show("form")), await draw(show("address")), await draw(show("ready"))];
    for (const height of [550, 580, 600, 640, 900]) {
      const at = `the ${panel} in a ${height} px high window`;
      await page.setViewportSize({ width: 1400, height });
      for (const css of cssOrders(styles)) {
        await showMarkup(page, empty, css);
        const start = await readSend(page);
        assert.ok(start.room >= 16, `Withdraw stands inside ${at}: ${start.room} px over its edge`);
        assert.ok(start.field <= start.dock, `the address field is clear of Withdraw in ${at}: ${start.field} over ${start.dock}`);
        await showMarkup(page, wrong, css);
        assert.equal((await readSend(page)).button, start.button, `a wrong name moves nothing in ${at}`);
        await showMarkup(page, ready, css);
        const sent = await readSend(page);
        assert.deepEqual([sent.button, sent.address, sent.cut], [start.button, 66, false], `the whole address stands above a still Withdraw in ${at}`);
        const { field, dock } = await readWithdraw(page);
        assert.ok(field <= dock, `the address field scrolls clear of Withdraw in ${at}: ${field} over ${dock}`);
      }
    }
  }
});

/** On 2026-12-24 a 550 px high window, or a phone's keyboard, left Bridge's button under the window's edge, with nothing to say so. */
test("Bridge's button stays in view in a short window and over the keyboard, clear of the fields", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { bridging }, styles } = await styledSheets();
  const page = await browser.newPage();
  for (const [frame, width, height, keyboard] of [["desktop", 1400, 550], ["desktop", 1400, 900], ["phone", 390, 844, 508], ["phone", 320, 568, 308]] as const) {
    await page.setViewportSize({ width, height });
    for (const amount of ["", "100", "1000"]) {
      const html = await draw(bridging(frame, amount), keyboard);
      for (const css of cssOrders(styles)) {
        await showMarkup(page, html, css);
        const at = `${amount || "nothing"} to bridge at ${width} x ${keyboard ?? height}`;
        const { room, answers, amountEnd, coinEnd, dock, details } = await page.evaluate(readBridge);
        assert.ok(room >= 16 && answers, `the button stands inside its window with ${at}: ${room} px over its edge`);
        assert.ok(amountEnd <= dock, `the amount is clear of the button with ${at}`);
        assert.ok(coinEnd <= dock, `the coin that arrives scrolls clear of the button with ${at}`);
        assert.ok(details, `what follows the button takes a press with ${at}`);
      }
    }
  }
});

/** On 2026-12-25 a phone wider than 390 px lost the line round the sheet beside the button: one rem is more there than the sheet's side. */
test("the ground under a sheet's button stops at the line round the sheet, on a large phone too", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { phones, bridging }, styles } = await styledSheets();
  const page = await browser.newPage();
  for (const [name, sheet] of [["Withdraw", phones.Withdraw], ["Bridge", bridging("phone", "100")]] as const) {
    const html = await draw(sheet);
    for (const width of [390, 440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const css of cssOrders(styles)) {
        await showMarkup(page, html, css);
        assert.deepEqual(await page.evaluate(readGround), { left: 1, right: 1 }, `${name} at ${width} px`);
      }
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

/**
 * Before any scroll: where the sheet, the address field's end and Withdraw's part and button stand, the room under the
 * button, and the address above it: its characters, its lines, and whether it runs out of the sheet.
 */
function readSend(page: Page) {
  return page.evaluate(() => {
    const address = document.querySelector<HTMLElement>("[data-ws-dock] > p > span");
    const sheet = document.querySelector('[role="dialog"]')!.getBoundingClientRect();
    const button = document.querySelector("[data-ws-dock] button")!.getBoundingClientRect();
    return {
      sheet: sheet.top,
      button: button.top,
      room: sheet.bottom - button.bottom,
      field: [...document.querySelectorAll('[role="dialog"] input')].at(-1)!.getBoundingClientRect().bottom,
      dock: document.querySelector("[data-ws-dock]")!.getBoundingClientRect().top,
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

/** Bridge as it opens: its button and amount. Then the coin that arrives scrolled into view, and at the end what follows the button. Run in the page. */
function readBridge() {
  const box = (element: Element) => element.getBoundingClientRect();
  const hit = (element: Element) => element.contains(document.elementFromPoint(box(element).left + box(element).width / 2, box(element).top + box(element).height / 2));
  const window = document.querySelector('[role="dialog"]')!;
  const place = document.querySelector("[data-ws-dock]")!;
  const button = place.querySelector("button")!;
  const opened = { room: box(window).bottom - box(button).bottom, answers: hit(button), amountEnd: box(window.querySelector("input")!).bottom, dock: box(place).top };
  const coin = window.querySelector('[data-ws-opens="get"]')!;
  coin.scrollIntoView({ block: "nearest" });
  const coinEnd = box(coin).bottom - box(place).top + opened.dock;
  window.scrollTop = window.scrollHeight;
  const recent = [...window.querySelectorAll('[aria-label="Recent bridges"] button, [aria-expanded]')];
  return { ...opened, coinEnd, details: recent.length > 0 && recent.every(hit) };
}

/** From the sheet's sides to the ground under its button. Run in the page. */
function readGround() {
  const sheet = document.querySelector('[role="dialog"]')!.getBoundingClientRect();
  const ground = document.querySelector("[data-ws-dock]")!.getBoundingClientRect();
  return { left: ground.left - sheet.left, right: sheet.right - ground.right };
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
