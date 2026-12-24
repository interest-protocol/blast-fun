import assert from "node:assert/strict";
import test from "node:test";

import { openHome } from "../lib/home.ts";
import { COINS } from "../stub/board.ts";

/** Address, and something that is there only once the page itself has loaded. */
const PAGES = {
  Home: ["/", "a[href^='/coin/']"],
  Coin: [`/coin/${encodeURIComponent(COINS.AUG!.coinType)}`, "[data-coin-identity]"],
  Launch: ["/launch", "button[aria-label^='Trading pair']"],
  Leaderboard: ["/leaderboard", "h1:has-text('PnL Leaderboard')"],
  Signals: ["/notifications", "[aria-label=Bonding] [data-item-index]"],
} as const;

declare global {
  interface Window { refused: string[] }
}

/**
 * Notes what the site's security rule refuses. The browser writes each one to the console in red. One kind is known: the
 * `style` of base-ui's hidden inputs in the server's HTML, which `library-csp.css` hides instead.
 */
function noteRefusals() {
  window.refused = [];
  addEventListener("securitypolicyviolation", ({ effectiveDirective, blockedURI, target }) => {
    const known = effectiveDirective === "style-src-attr" && target instanceof Element && target.matches("input[aria-hidden=true][tabindex='-1']");
    if (!known) window.refused.push(`${effectiveDirective} ${blockedURI} ${target instanceof Element ? target.outerHTML.slice(0, 200) : ""}`.trim());
  });
  // The local page server allows eval, which the site refuses, so a library that only asks whether it may is noted here.
  const ask = ([body, ...rest]: unknown[]) => { if (body === "" && !rest.length) window.refused.push("script-src eval"); };
  window.Function = new Proxy(Function, {
    apply: (target, self, args) => { ask(args); return Reflect.apply(target, self, args); },
    construct: (target, args, as) => { ask(args); return Reflect.construct(target, args, as); },
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: no page does what the site's security rule refuses`, async (t) => {
    const { page } = await openHome(t, { frame, path: "about:blank", signedIn: true, reducedMotion: true });
    await page.addInitScript(noteRefusals);
    for (const [name, [path, ready]] of Object.entries(PAGES)) {
      await page.goto(path, { timeout: 60_000 });
      await page.locator(ready).filter({ visible: true }).first().waitFor();
      assert.deepEqual(await page.evaluate(() => window.refused), [], name);
    }
  });
}
