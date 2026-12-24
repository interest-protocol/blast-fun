import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { Page } from "playwright-core";

import { installTestDom } from "./fixtures/social/test-dom.ts";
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

/** Every page the phone's Profile menu opens, and two more windows whose parts stand closer or further apart. */
async function loadSheets() {
  const [appearance, audio, controls, display, quickBuy, status, sheet, kitWindow, health, swap, review] = await Promise.all([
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
    Display: <display.DisplayMenu settings={{ open: true, setOpen: noop, focus: false, setFocus: noop, top: false, setTop: noop }} />,
    Theme: <appearance.HomeAppearance><OpenTheme /></appearance.HomeAppearance>,
    Sound: <audio.AudioMenu profile={{ open: true, onOpenChange: noop, onBack: noop, trigger: { current: null } }} />,
    Status: <sheet.KitSheet open><sheet.KitSheetPopup>
      <sheet.KitSheetHeader icon={<status.StatusIcon pending={health.online.pending} tone={health.online.tone} />} onBack={noop} title="Service status" /><status.StatusDetails status={health.online} />
    </sheet.KitSheetPopup></sheet.KitSheet>,
    Swap: <KitWindow open><KitWindowPopup className={swap.default.dialog} title="Swap">Pay</KitWindowPopup></KitWindow>,
    Review: <KitWindow open><KitWindowPopup className={review.default.modal} title="Review">Schedule</KitWindowPopup></KitWindow>,
  };
}

test("the handle, the title and its buttons stand in one place in every phone sheet", { timeout: 120_000 }, async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: sheets, styles } = await withStyles(loadSheets);
  const drawn = new Map<string, string>();
  for (const [name, sheet] of Object.entries(sheets)) {
    const mount = document.body.appendChild(document.createElement("div"));
    mount.dataset.blastUi = "";
    const root = createRoot(mount);
    await act(async () => root.render(sheet));
    drawn.set(name, document.querySelector('[role="dialog"]')!.parentElement!.outerHTML.replaceAll(/ data-starting-style=""/g, ""));
    await act(async () => root.unmount());
    mount.remove();
  }
  const page = await browser.newPage();
  for (const css of cssOrders(styles)) for (const [width, height] of [[390, 844], [320, 560]] as const) {
    await page.setViewportSize({ width, height });
    const heads: Record<string, Awaited<ReturnType<typeof readHead>>> = {};
    for (const [name, html] of drawn) {
      await showMarkup(page, html, css);
      heads[name] = await readHead(page);
    }
    const { handle, title, Close } = heads.Status!;
    const Back = { ...heads.Status!.Back!, y: title };
    assert.equal(Close!.y, title, `the buttons stand on the title's line at ${width} px`);
    for (const [name, head] of Object.entries(heads)) {
      assert.deepEqual(head, { handle, title, Close, ...(head.Back && { Back }) }, `${name} at ${width} px`);
    }
  }
});

/** From the sheet's top to the middle of its handle, title and buttons, and from each button to the sheet's nearer side. */
function readHead(page: Page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('[role="dialog"]')!;
    const box = sheet.getBoundingClientRect();
    const line = document.createRange();
    line.selectNodeContents([...sheet.querySelector(".k-head h2")!.childNodes].find(node => node.nodeType === Node.TEXT_NODE)!);
    const y = ({ top, height }: DOMRect) => Math.round(top + height / 2 - box.top);
    const x = ({ left, right }: DOMRect) => Math.round(Math.min(left - box.left, box.right - right));
    const buttons = [...sheet.querySelectorAll(".k-head button")].map((button) => {
      const at = button.getBoundingClientRect();
      return [button.getAttribute("aria-label"), { x: x(at), y: y(at) }];
    });
    return {
      handle: y(sheet.querySelector(".k-grab")!.getBoundingClientRect()),
      title: y(line.getClientRects()[0]!),
      ...Object.fromEntries(buttons) as { Back?: { x: number; y: number }; Close?: { x: number; y: number } },
    };
  });
}
