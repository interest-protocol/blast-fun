import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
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
 * a step that draws its own head, and Withdraw from an empty form to one ready to send. The coin page's trade sheet is
 * not here: its title takes no row, and it has its own test below. On a desktop the same Withdraw stands in the portfolio drawer and in the wallet dialog.
 */
async function loadSheets() {
  const [appearance, audio, controls, display, quickBuy, status, sheet, kitWindow, health, swap, review, button, bridge, trade, wallet, flow, portfolio, card] = await Promise.all([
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
    import("../src/components/blast-ui/blocks/coin/CoinTradeCard.tsx"),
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
    "Withdraw empty": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="form" />,
    "Withdraw cut address": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="address" />,
    "Withdraw lookup": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="lookup" />,
    "Withdraw name": <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="name" />,
    Withdraw: <wallet.PhoneWalletFlowExample tab="withdraw" withdraw="ready" />,
  };
  const bridging = (frame: "desktop" | "phone", amount: string) => <bridge.BridgeDemoExample frame={frame} start={{ amount, wallet: { name: "MetaMask", family: "evm", net: "base" } }} />;
  const tradeSheet = <trade.TradeSheet onClose={noop} open title="Trade"><card.CoinTradeCard id="sheet" modes={null} onSide={noop} side="buy">Amount</card.CoinTradeCard></trade.TradeSheet>;
  return { phones, desktop, bridging, tradeSheet };
}

const load = () => withStyles(loadSheets);
let loaded: ReturnType<typeof load> | undefined;
/** Both layout tests draw from one load: a module gives its sheet up once. */
const styledSheets = () => (loaded ??= load());

/** What each head offers: Close, one way back, or both on a step inside a window. */
const BUTTONS: Readonly<Record<string, readonly string[]>> = {
  "Quick buy": ["Back", "Close"], Theme: ["Back", "Close"], Sound: ["Back", "Close"], Status: ["Back", "Close"],
  Display: ["Close"], Swap: ["Close"], Review: ["Close"], Overlays: ["Close"],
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
      for (const [name, { button }] of sends) {
        assert.equal(button, ready.button, `${name}: the button stands still on the way to a ready Withdraw at ${width} px`);
      }
      const empty = sends.get("Withdraw empty")!;
      assert.ok(empty.button - empty.dock <= 8, `no empty band over the button at ${width} px: ${empty.button - empty.dock} px`);
      await showMarkup(page, typing, css);
      const { field, dock, button } = await readWithdraw(page);
      assert.ok(field <= dock, `the address stays above Withdraw at ${width} px: ${field} over ${dock}`);
      assert.ok(button < keyboard, `Withdraw stays above the keyboard at ${width} px: ${button} of ${keyboard}`);
    }
  }
});

/** How the sheet closes must be plain to see. The title has no row, so Close shares the tabs'. */
test("a phone's trade sheet stands on the bottom edge, with Close in its corner beside the tabs", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { tradeSheet }, styles } = await styledSheets();
  const page = await browser.newPage({ hasTouch: true, isMobile: true });
  const html = await draw(tradeSheet);
  for (const [width, height] of [[390, 844], [390, 659], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    for (const css of cssOrders(styles)) {
      await showMarkup(page, html, css);
      const sheet = page.getByRole("dialog", { name: "Trade" });
      const box = (await sheet.boundingBox())!;
      assert.deepEqual([box.x, box.width, box.y + box.height], [0, width, height], `it meets the screen's edges at ${width} px`);
      assert.ok(box.y >= 44, `there is room to press above it at ${height} px: ${box.y} px`);
      const { close, tabs, title, answers } = await sheet.evaluate((element) => {
        const of = (one: Element) => { const { x, y, width, height, right } = one.getBoundingClientRect(); return { x, right, width, middle: y + height / 2 }; };
        const button = element.querySelector('[aria-label="Close"]')!;
        const at = of(button);
        return {
          close: at, tabs: of(element.querySelector('[role="tablist"]')!), title: Math.max(of(element.querySelector("h2")!).width, element.querySelector("h2")!.parentElement!.offsetHeight),
          answers: document.elementFromPoint(at.x + at.width / 2, at.middle)?.closest("button") === button,
        };
      });
      assert.ok(answers, "Close takes a press");
      assert.equal(close.x, 16, "it has every sheet's corner");
      assert.ok(Math.abs(close.middle - tabs.middle) <= 1 && close.right + 8 <= tabs.x, `it stands in the tabs' row: ${JSON.stringify({ close, tabs })}`);
      assert.ok(title <= 1, "the title takes no room");
    }
  }
});

/** The sheet's own keyboard code, for a page that has only its markup. */
const keyboardCode = ["sheet-field.ts", "sheet-viewport.ts"].map((file) => stripTypeScriptTypes(
  readFileSync(new URL(`../src/components/blast-ui/${file}`, import.meta.url), "utf8"),
).replaceAll(/^import .*$/gm, "").replaceAll(/^export /gm, "")).join("\n");

/**
 * On 2026-12-25 an iPhone's keyboard hid the address field behind the button, and the found address hid it again. No
 * Chrome opens a phone's keyboard, so the visual viewport is made as small as one leaves it.
 */
test("a field in use stays in view when the keyboard opens and when the part under it grows", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { phones, bridging }, styles } = await styledSheets();
  const page = await browser.newPage({ hasTouch: true, isMobile: true });
  const [empty, ready, bridge] = [await draw(phones["Withdraw empty"]), await draw(phones.Withdraw), await draw(bridging("phone", "100"))];
  for (const [width, height, keyboard] of [[390, 844, 430], [390, 844, 400], [320, 568, 270], [320, 568, 256], [320, 568, 230], [667, 375, 170]] as const) {
    await page.setViewportSize({ width, height });
    for (const css of cssOrders(styles)) {
      for (const [name, html, field, found] of [["amount", empty, 0, ready], ["address", empty, -1, ready], ["Bridge's amount", bridge, 0, null]] as const) {
        await showMarkup(page, html, css);
        await typeOverKeyboard(page, { name: `${name} at ${width} px over ${keyboard} px`, field, height, keyboard, found });
      }
    }
  }
});

type Typing = Readonly<{ name: string; field: number; height: number; keyboard: number; /** The form once its address is found. */ found: string | null }>;

async function typeOverKeyboard(page: Page, { name, field, height, keyboard, found }: Typing) {
  // Safari before 17.4 has no `checkVisibility`, and the field must stay in view there too.
  await page.addScriptTag({ content: `delete Element.prototype.checkVisibility;\n${keyboardCode}\n${inUse.toString()}` });
  const open = await page.evaluate(openKeyboard, { field, height, keyboard });
  assert.ok(open.top >= 0 && open.bottom >= 0, `the ${name} is in view: ${JSON.stringify(open)}`);
  if (found === null) return;
  const grown = await page.evaluate(growFoot, found);
  assert.ok(grown.top >= 0 && grown.bottom >= 0, `the ${name} stays in view once the address is found: ${JSON.stringify(grown)}`);
  // Lower than this the button scrolls with the form.
  if (keyboard >= 256) assert.equal(grown.button, open.button, `the button stays under the thumb with the ${name}`);
  const kept = await page.evaluate(scrollByHand);
  assert.equal(kept.after, kept.before, `a scroll by hand is left alone with the ${name}`);
}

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

test("Trade's and a presale window's button count as the foot a field must stay above", async () => {
  const { TradeDock } = await import("../src/components/blast-ui/blocks/coin/CoinTradeCard.tsx");
  const { commitDock } = await import("../src/components/social/commit/commit-place.tsx");
  const { renderToStaticMarkup } = await import("react-dom/server");
  assert.match(renderToStaticMarkup(<TradeDock docked>Buy</TradeDock>), /data-sheet-dock/);
  assert.match(renderToStaticMarkup(<>{commitDock("window")!("Buy")}</>), /data-sheet-dock/);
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

/** Room over and under the field in use, inside the sheet and above its foot, and where the button stands. Run in the page. */
function inUse() {
  const sheet = document.querySelector('[role="dialog"]')!.getBoundingClientRect();
  const field = document.activeElement!.getBoundingClientRect();
  const foot = document.querySelector("[data-ws-dock]")!.getBoundingClientRect();
  return { top: Math.round(field.top - sheet.top), bottom: Math.round(Math.min(sheet.bottom, foot.top > field.top ? foot.top : sheet.bottom) - field.bottom), button: Math.round(document.querySelector("[data-ws-dock] button")!.getBoundingClientRect().top) };
}

/** Focuses a field, then lets the keyboard take its part of the screen, as a phone does. Run in the page. */
function openKeyboard({ field, height, keyboard }: Readonly<{ field: number; height: number; keyboard: number }>) {
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height });
  Object.assign(window, { viewport });
  const page = window as unknown as { bindSheetViewport: (layer: Element, viewport: unknown) => void; inUse: typeof inUse };
  page.bindSheetViewport(document.querySelector('[role="dialog"]')!.parentElement!, viewport);
  [...document.querySelectorAll<HTMLElement>('[role="dialog"] input')].at(field)!.focus({ preventScroll: true });
  viewport.height = keyboard;
  viewport.dispatchEvent(new Event("resize"));
  return page.inUse();
}

/** What is sent, the whole address and the warning arrive over the button while the field is in use. Run in the page. */
async function growFoot(ready: string) {
  const page = window as unknown as { inUse: typeof inUse };
  const found = new DOMParser().parseFromString(ready, "text/html").querySelector("[data-ws-dock] > p")!;
  document.querySelector("[data-ws-dock] > p")!.replaceWith(found);
  // The browser tells of a new size after a frame is laid out.
  for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
  return page.inUse();
}

/** The reader scrolls the sheet back up, and the phone pans under them. Run in the page. */
function scrollByHand() {
  const sheet = document.querySelector('[role="dialog"]')!;
  sheet.scrollTop = 0;
  const before = sheet.scrollTop;
  (window as unknown as { viewport: EventTarget }).viewport.dispatchEvent(new Event("scroll"));
  return { before, after: sheet.scrollTop };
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
