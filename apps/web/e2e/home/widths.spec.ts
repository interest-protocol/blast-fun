import assert from "node:assert/strict";
import test from "node:test";

import { openHome } from "../lib/home.ts";
import { COINS, VIEWER } from "../stub/board.ts";

/** The screens people hold: small and current iPhones, the Duo shut and open, iPads, laptops, then wide desktops. */
const WIDTHS = {
  phone: [320, 393, 402, 440, 466, 626, 744],
  desktop: [768, 834, 1024, 1194, 1280, 1440, 1728, 1920, 2560, 3440],
} as const;

/** The widest a page's column gets: a reading page stops at 67.5rem, Home and a coin at the whole workspace, 160rem. */
const WIDEST = { reading: 1080, board: 2560 } as const;

/** Name, address, measure, and something that is there only once the page itself has loaded. The stub has no rankings
 *  or invites, so those two pages show their failed state. */
const PAGES = [
  ["Home", "/", "board", "a[href^='/coin/']"],
  ["Coin", `/coin/${encodeURIComponent(COINS.AUG!.coinType)}`, "board", "[data-coin-identity]"],
  ["Launch", "/launch", "reading", "button[aria-label^='Trading pair']"],
  ["Leaderboard", "/leaderboard", "reading", "h1:has-text('PnL Leaderboard')"],
  ["Claims", "/claims", "reading", "text=Creator earnings"],
  ["Settings", "/settings", "reading", "text=Animations"],
  ["Signals", "/notifications", "reading", "[aria-label=Bonding] [data-item-index]"],
  ["Invites", "/invites", "reading", "text=People you invited"],
  ["Airdrop", "/airdrop", "reading", "text=Same amount"],
  ["Vestings", "/vesting", "reading", "h1:has-text('Explore vestings')"],
  ["Create vesting", "/vesting/new", "reading", "text=Amount to lock"],
  ["Profile", `/@${VIEWER.callsign}`, "reading", `h1:has-text('${VIEWER.displayName}')`],
] as const;

/**
 * What a trader sees break: the page scrolls sideways, a button, tab or title falls onto a second line, rows show
 * around the bottom bars, or the page's last control stays under their edge, which takes its press.
 */
function broken(): string[] {
  const shown = (element: Element) => {
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && element.checkVisibility({ visibilityProperty: true }) && !element.closest("[inert], [aria-hidden=true]");
  };
  const lines = (element: Element) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      if (!text.textContent!.trim() || !shown(text.parentElement!)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      const tops = [...range.getClientRects()].filter((line) => line.width > 1).map((line) => line.top);
      if (Math.max(...tops) - Math.min(...tops) > 6) return true;
    }
    return false;
  };
  // The Bundle tile is a small card: its second line says what the figure counts.
  const labels = document.querySelectorAll("h1, button:not(.wrap, [aria-label$='Open the map']), a.k-btn, a[data-ui-button], [role=tab], [role=radio]");
  const sideways = document.documentElement.scrollWidth > innerWidth + 1;
  const bars = [...document.querySelectorAll("[data-shell-dock], [data-shell-tabbar], [data-second-bar], [data-second-bar] > nav")]
    .filter(shown).map((bar) => bar.getBoundingClientRect().top).filter((top) => top > innerHeight / 2);
  const barsHeight = innerHeight - Math.min(...bars);
  const edge = parseFloat(getComputedStyle(document.querySelector("[data-app-shell]")!, "::after").height);
  scrollTo(0, document.documentElement.scrollHeight);
  const last = [...document.querySelectorAll("main :is(a, button)")]
    .filter((control) => shown(control) && !control.closest("[data-shell-tabbar], [data-second-bar]")).at(-1);
  const covered = last && last.getBoundingClientRect().bottom > innerHeight - edge + 1;
  scrollTo(0, 0);
  return [
    ...(barsHeight > edge ? [`the bottom bars start ${barsHeight}px up and the page's edge is ${edge}px`] : []),
    ...(covered ? [`the last control stays under the page's bottom edge: ${last.textContent!.trim().slice(0, 40)}`] : []),
    ...(sideways ? [`the page is ${document.documentElement.scrollWidth}px wide`] : []),
    ...[...labels].filter((label) => shown(label) && lines(label)).map((label) => `two lines: ${label.textContent!.trim().slice(0, 40)}`),
  ];
}

/** How wide the page's own column is, without its gutters. */
function columnWidth(): number {
  const main = document.querySelector("[data-desktop-home] .gut, [data-app-shell] main:not(:has([data-desktop-home]))")!;
  const style = getComputedStyle(main);
  return main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

for (const [name, path, measure, ready] of PAGES) {
  for (const frame of ["phone", "desktop"] as const) {
    test(`${frame}: ${name} holds its shape at every popular width`, async (t) => {
      const { page } = await openHome(t, { frame, path, signedIn: true, reducedMotion: true });
      await page.locator(ready).filter({ visible: true }).first().waitFor();
      for (const width of WIDTHS[frame]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(250);
        assert.deepEqual(await page.evaluate(broken), [], `${name} at ${width}px`);
        if (frame === "desktop") assert.ok(await page.evaluate(columnWidth) <= WIDEST[measure] + 1, `${name} at ${width}px`);
      }
    });
  }
}

// On an ultrawide screen the header and the page stop at Home's measure; the dock once ran on to the window's edges.
test("desktop: the dock keeps the header's edges on every wide screen", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: "/claims", signedIn: true, reducedMotion: true });
  await page.locator("[data-shell-dock]").waitFor();
  for (const width of [1194, 1728, 2560, 3440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(250);
    const [dock, header] = await page.evaluate(() => {
      const dockBox = document.querySelector("[data-shell-dock]")!.getBoundingClientRect();
      const row = document.querySelector("header.bar > *")!;
      const rowBox = row.getBoundingClientRect(), style = getComputedStyle(row);
      return [[dockBox.left, dockBox.right], [rowBox.left + parseFloat(style.paddingLeft), rowBox.right - parseFloat(style.paddingRight)]]
        .map((edges) => edges.map(Math.round));
    });
    assert.deepEqual(dock, header, `at ${width}px`);
  }
});

// Fails if the Claim button, which comes once the page knows the reader's wallet, moves anything in the row it joins.
test("a vesting is the same size with its arrow as with Claim", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "about:blank" });
  const widths = [320, 375, 393, 768, 1024, 1440];
  const places = async (id: string) => {
    await page.goto(`/dev/ui/frame/${id}`, { waitUntil: "load" });
    await page.locator("article").first().waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const seen = [];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      seen.push(await page.locator("article").evaluateAll(rows => rows.map(row => [row, ...row.children].map(part => {
        const { x, y, width, height } = part.getBoundingClientRect();
        return [x, y, width, height].map(Math.round).join(" ");
      }))));
    }
    return seen;
  };
  const arrows = await places("vesting-explore");
  const claims = await places("vesting-explore-claim");
  assert.equal(await page.getByRole("link", { name: "Claim" }).count(), arrows[0]!.length);
  for (const [index, width] of widths.entries()) assert.deepEqual(claims[index], arrows[index], `${width}px`);
});
