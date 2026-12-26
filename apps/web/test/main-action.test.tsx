import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";
import { SUI_ADDRESS_WANTED } from "#web/lib/sui-address-input.ts";

const { parts: { MainAction }, styles } = await withStyles(() => import("#web/components/blast-ui/kit/MainAction.tsx"));

/** The room Create vesting's side card leaves its button beside the form: 18.75rem less the card's 1rem on each side. */
const NARROWEST = 268;

test("the main button names a wrong address on one line, also in Create vesting's narrow card", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ viewport: { width: 1000, height: 200 } });
  const html = renderToStaticMarkup(<MainAction verb="Review vesting" block={{ reason: SUI_ADDRESS_WANTED, tone: "wrong" }} onPress={() => undefined} />);
  for (const css of cssOrders(styles)) {
    await showMarkup(page, html, `${css} main{inline-size:${NARROWEST}px}`);
    const { button, lines, inside } = await page.evaluate(() => {
      const box = document.querySelector("button")!;
      const words = box.querySelector(".num")!;
      const range = document.createRange();
      range.selectNodeContents([...words.childNodes].at(-1)!);
      const edges = box.getBoundingClientRect(), text = words.getBoundingClientRect();
      return { button: edges.height, lines: new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size, inside: text.left > edges.left && text.right < edges.right };
    });
    assert.deepEqual({ button, lines, inside }, { button: 48, lines: 1, inside: true });
  }
});
