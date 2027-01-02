import assert from "node:assert/strict";
import test from "node:test";

import type { Page } from "playwright-core";

import { BASE_URL, openHome } from "../lib/home.ts";
import { COINS } from "../stub/board.ts";

/** Address, and something that is there only once the page itself has loaded: on a coin, its chart. */
const PAGES = [
  ["/", "a[href^='/coin/']"],
  [`/coin/${encodeURIComponent(COINS.AUG!.coinType)}`, "[data-kline-plot] canvas"],
  ["/launch", "button[aria-label^='Trading pair']"],
  ["/leaderboard", "h1:has-text('PnL Leaderboard')"],
  ["/notifications", "[aria-label=Bonding] [data-item-index]"],
] as const;

declare global {
  interface Window { noteRefused(what: string): Promise<void> }
}

/**
 * Notes what the site's security rule refuses. The browser writes each one to the console in red. The local page server
 * adds two tools the site does not have: Next's own panel, and the eval with which React names its stack frames.
 */
function noteRefusals() {
  addEventListener("securitypolicyviolation", ({ effectiveDirective, blockedURI, sourceFile, target }) => {
    if (/_compiled_(next-devtools|react-server-dom)/.test(sourceFile ?? "")) return;
    const element = target instanceof Element ? target.outerHTML.slice(0, 200) : "";
    void window.noteRefused([location.pathname, effectiveDirective, blockedURI, sourceFile, element].filter(Boolean).join(" "));
  });
}

/**
 * The local page server and its tools need eval, which the site refuses. The site's own rule goes beside it, to report
 * and not to refuse. A document answered here comes from no address, so the browser asks before it reaches the local
 * page server's socket, without which that server's pages never start.
 */
async function reportEval(page: Page) {
  const { origin } = new URL(BASE_URL);
  await page.context().grantPermissions(["local-network-access"], { origin });
  await page.route((url) => url.origin === origin, async (route) => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    const headers = response.headers();
    const rule = headers["content-security-policy"];
    assert.ok(rule?.includes(" 'unsafe-eval'"), "the page server's rule allows eval");
    return route.fulfill({ response, headers: { ...headers, "content-security-policy-report-only": rule.replace(" 'unsafe-eval'", "") } });
  });
}

for (const frame of ["phone", "desktop"] as const) {
  test(`${frame}: no page does what the site's security rule refuses`, async (t) => {
    const { page } = await openHome(t, { frame, path: "about:blank", signedIn: true, reducedMotion: true });
    const refused: string[] = [];
    await page.exposeFunction("noteRefused", (what: string) => { refused.push(what); });
    await page.addInitScript(noteRefusals);
    await reportEval(page);
    for (const [path, ready] of PAGES) {
      await page.goto(path, { timeout: 60_000 });
      await page.locator(ready).filter({ visible: true }).first().waitFor({ timeout: 60_000 });
    }
    assert.deepEqual(refused, []);
  });
}

test("desktop: a figure that starts to turn after the page refreshed shows its digits, not every digit there is", async (t) => {
  const { page, setReducedMotion } = await openHome(t, { frame: "desktop", signedIn: true });
  const total = page.locator("[data-header-balance] [data-total]");
  const turning = total.locator("number-flow-react");
  await turning.waitFor({ state: "attached", timeout: 20_000 });
  // With less motion the total is plain text, so the digits are made anew once motion is back.
  await setReducedMotion(true);
  await turning.waitFor({ state: "detached" });

  // A refresh renders every layout again, with its own request's nonce. The document keeps its first policy.
  const first = await page.evaluate(() => document.querySelector<HTMLScriptElement>('script[type="application/ld+json"]')?.nonce);
  assert.ok(first, "the root layout's script carries the document's nonce");
  await page.evaluate(() => (window as unknown as { next: { router: { refresh(): void } } }).next.router.refresh());
  await page.waitForFunction((before) => document.querySelector<HTMLScriptElement>('script[type="application/ld+json"]')?.nonce !== before, first, { timeout: 60_000 });

  await setReducedMotion(false);
  await turning.waitFor({ state: "attached" });
  const drawn = await turning.evaluate((figure) => [...figure.shadowRoot!.querySelectorAll(".digit__num, .symbol__value")]
    .filter((part) => part.checkVisibility()).map((part) => part.textContent).join(""));
  assert.equal(drawn, await total.locator(".vh").textContent());
});
