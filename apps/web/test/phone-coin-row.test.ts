import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { transform } from "lightningcss";
import { chromium, type Locator, type Page } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";

import { assertHomeRowButtons, assertLaunchRowLayout, assertLongTickerLines } from "./fixtures/phone-coin-row.ts";

// Node's normal TSX hook stubs CSS modules. Load the real styles for this
// fixture so a kit change can fail the contributor gate without a Next server.
async function launchRows() {
  const sheets: string[] = [];
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.endsWith(".module.css")) return next(url, context);
      const filename = fileURLToPath(url);
      const { code, exports } = transform({ filename, code: readFileSync(filename), cssModules: true });
      sheets.push(code.toString());
      const classes = Object.fromEntries(Object.entries(exports!).map(([key, value]) => [key, value.name]));
      return { shortCircuit: true, format: "module", source: `export default ${JSON.stringify(classes)}` };
    },
  });
  try {
    const { default: examples } = await import("../src/components/blast-ui/blocks/home/phone/PhoneCoinRow.example.tsx");
    const example = examples.find(row => row.id === "phone-coin-row-states")!;
    return { html: renderToStaticMarkup(example.render()), styles: sheets.join("\n") };
  } finally {
    hooks.deregister();
  }
}

// Hold each target down, then release outside it so no action runs.
async function assertRowFeedback(page: Page, row: Locator, controls: Locator[]) {
  const fill = () => row.evaluate(node => getComputedStyle(node).backgroundColor);
  const idle = await fill();
  const link = row.locator(".k-row > a");
  for (const target of [link, ...controls]) {
    // Press over the tile, clear of the publication link near the middle.
    await target.hover(target === link ? { position: { x: 20, y: 24 } } : {});
    await page.mouse.down();
    try {
      assert.ok(await target.evaluate(node => node.matches(":active")));
      assert.equal(await fill() !== idle, target === link,
        "Only pressing the coin link highlights the full row behind both trade buttons");
    } finally {
      await page.mouse.move(0, 0);
      await page.mouse.up();
    }
    assert.equal(await fill(), idle);
  }
}

test("Launches keeps one row height, one Buy size and stable trade targets in either CSS order", async (t) => {
  // The Ubuntu contributor runner ships Chrome. A local checkout may have no browser.
  const path = process.env.CHROME_PATH;
  const chrome = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/opt/google/chrome/chrome";
  if (!process.env.CI && !path && !existsSync(chrome)) return t.skip("Set CHROME_PATH to run the phone layout test");
  const browser = await chromium.launch(path ? { executablePath: path } : { channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await page.route("**/*", route => route.abort());
  const { html, styles } = await launchRows();
  const font = readFileSync(new URL("../analytics/public/fonts/geist.woff2", import.meta.url)).toString("base64");
  const kit = ["blast-ui.css", "kit/kit.css"].map(file =>
    readFileSync(new URL(`../src/components/blast-ui/${file}`, import.meta.url), "utf8")).join("\n");
  for (const css of [kit + styles, styles + kit]) {
    await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font});font-weight:100 900}body{margin:0}${css}</style>
      <div data-blast-ui data-theme="dark"><main data-kit>${html}</main></div>`);
    await assertLaunchRowLayout(page);
    const held = page.locator(".m-qbw").filter({ has: page.getByRole("button", { name: "Sell Long", exact: true }) });
    await assertRowFeedback(page, held, [held.locator(".m-qb"), held.locator("[data-card]"), held.locator(".coinPostQuantumLink")]);
    const first = page.locator(".m-qbw").filter({ hasText: "FIRST" });
    await assertRowFeedback(page, first, [first.locator("[data-press] button")]);
    await page.locator("main").evaluate(main => { main.dataset.phoneHome = ""; });
    await assertHomeRowButtons(page);
    await assertLongTickerLines(page);
  }
});
