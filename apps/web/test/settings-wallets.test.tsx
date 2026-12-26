import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

installTestDom();
// Next's bundler unwraps the picture component; here a plain one stands in.
const picture = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))}; export default ({ unoptimized, ...props }) => createElement("img", props);`;
registerHooks({ resolve: (specifier, context, next) => specifier === "next/image"
  ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(picture)}` } : next(specifier, context) });

const { styles, parts: [{ SettingsView }] } = await withStyles(() => Promise.all([import("../src/components/social/settings/SettingsView.tsx")]));

const none = () => undefined;
// The widest figures an address can have.
const WALLETS = (["embedded", "slush", "external"] as const).map((kind, index) => ({ address: `0x${"d8".repeat(31)}0${index}`, kind, linked_at_ms: 1 }));
const page = renderToStaticMarkup(
  <SettingsView callsign="kai" celebrate explorer="suiscan" mode="account" onCelebrate={none} buyAlerts onBuyAlerts={none} oneBuy={false} onOneBuy={none} cursorGlow={false} onCursorGlow={none}
    onExplorer={none} onLinkWallet={none} onUnlinkWallet={none} onLogOut={none} onNotification={none} onRetry={none} onSignIn={none} onTransactionDelay={none}
    settings={null} wallets={WALLETS} />,
);

function readWallets() {
  return [...document.querySelectorAll<HTMLElement>("[data-copy-value]")].map((address) => {
    const range = document.createRange();
    range.selectNodeContents(address);
    const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
    const button = address.closest("span")!.parentElement!.querySelector<HTMLElement>("button:not([data-copy-value])")?.getBoundingClientRect();
    return { lines, cut: address.scrollWidth > address.clientWidth, over: Boolean(button && range.getBoundingClientRect().right > button.left) };
  });
}

/** At 320 px a linked wallet's address broke onto a second line beside Unlink (seen 2026-12-25). */
test("a wallet's address stays whole on one line in Settings, on the narrowest phone too", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const tab = await browser.newPage({ hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  for (const css of cssOrders(styles)) {
    // The page's own side gutters, as Profile and Settings have them on a phone.
    await showMarkup(tab, `<div style="padding-inline:1rem">${page}</div>`, css);
    // The server draws the closed groups of a phone: open the wallets, as a press on their name does.
    await tab.evaluate(() => { document.querySelector("[data-copy-value]")!.closest<HTMLElement>("[data-surface]")!.style.display = "block"; });
    for (const width of [320, 360, 375, 390]) {
      await tab.setViewportSize({ width, height: 800 });
      assert.deepEqual(await tab.evaluate(readWallets), WALLETS.map(() => ({ lines: 1, cut: false, over: false })), `${width} px`);
    }
    // With larger text it may take a second line, but never runs under Unlink.
    await tab.setViewportSize({ width: 320, height: 800 });
    await tab.evaluate(() => { document.documentElement.style.fontSize = "150%"; });
    assert.deepEqual((await tab.evaluate(readWallets)).map(({ cut, over }) => ({ cut, over })), WALLETS.map(() => ({ cut: false, over: false })), "text at 150%");
  }
});
