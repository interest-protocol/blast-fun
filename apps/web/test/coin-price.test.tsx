import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

const noop = () => {};

/** On 2026-12-24 the kit's 18 px icon rule won on Pay: the drop hung out of its 16 px box, a pixel low and to the right. */
test("the price's coin mark is one drawing in the middle of the digits, on Pay, on the card and in a sentence", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const { parts: { CoinPrice, CoinPromotionsExample, PurchaseAction, SUI_PRICE }, styles } = await withStyles(async () => ({
    ...await import("../src/components/blast-ui/blocks/coin/CoinPrice.tsx"),
    ...await import("../src/components/blast-ui/blocks/coin/CoinPrice.example.tsx"),
    ...await import("../src/components/blast-ui/blocks/coin/PurchaseAction.tsx"),
    ...await import("../src/components/blast-ui/blocks/coin/CoinPromotions.example.client.tsx"),
  }));
  const html = renderToStaticMarkup(<>
    <PurchaseAction onPress={noop} press="pay" price={SUI_PRICE} signedIn step="" terms="" />
    <CoinPromotionsExample />
    <p><CoinPrice price={SUI_PRICE} /> for 24 hours</p>
  </>);
  const page = await browser.newPage();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const css of cssOrders(styles)) {
      await showMarkup(page, html, css);
      const marks = await page.evaluate(() => [...document.querySelectorAll("svg")].filter(({ nextElementSibling }) => nextElementSibling?.textContent === " SUI").map((mark) => {
        const box = mark.parentElement!.getBoundingClientRect();
        const { left, right, top, bottom, height } = mark.getBoundingClientRect();
        // A box of no height stands on the line the digits stand on, and Geist's digits are .71 of the text's size tall.
        const foot = document.createElement("span");
        foot.style.cssText = "display:inline-block;width:0;height:0;margin:0";
        mark.parentElement!.before(foot);
        const digits = foot.getBoundingClientRect().bottom - parseFloat(getComputedStyle(mark).fontSize) * 0.355;
        foot.remove();
        return {
          inside: left >= box.left - 0.01 && right <= box.right + 0.01 && height <= box.height + 0.01,
          across: Math.abs((left + right - box.left - box.right) / 2) < 0.1,
          down: Math.abs((top + bottom) / 2 - digits) < 0.6,
        };
      }));
      assert.equal(marks.length, 4, "Pay, both buttons of the card, and the sentence");
      for (const mark of marks) assert.deepEqual(mark, { inside: true, across: true, down: true }, `at ${width} px`);
    }
  }
});
