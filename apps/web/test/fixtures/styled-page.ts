import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { transform } from "lightningcss";
import { chromium, type Browser, type Page } from "playwright-core";

/**
 * Components with their real styles. Node's normal TSX hook stubs CSS modules, so a layout test loads its components
 * here: a style change can then fail the contributor gate without a Next server. A module gives its sheet up once, so
 * load everything a test file draws in one call.
 */
export async function withStyles<T>(load: () => Promise<T>) {
  const sheets: string[] = [];
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.endsWith(".module.css")) return next(url, context);
      const filename = fileURLToPath(url);
      // Next scopes class names only: a container named in one module is asked about in another.
      const { code, exports } = transform({ filename, code: readFileSync(filename), cssModules: { container: false } });
      sheets.push(code.toString());
      // A class comes with those it composes from its own sheet, as Next gives it.
      const classes = Object.fromEntries(Object.entries(exports!).map(([key, { name, composes }]) => {
        const own = composes.filter(({ type }) => type === "local").map((from) => from.name);
        return [key, [name, ...own].join(" ")];
      }));
      return { shortCircuit: true, format: "module", source: `export default ${JSON.stringify(classes)}` };
    },
  });
  try {
    return { parts: await load(), styles: sheets.join("\n") };
  } finally {
    hooks.deregister();
  }
}

/** The Ubuntu contributor runner ships Chrome. A local checkout may have none: the test is skipped there, and this returns null. */
export async function openChrome(t: TestContext): Promise<Browser | null> {
  const path = process.env.CHROME_PATH;
  const chrome = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "/opt/google/chrome/chrome";
  if (!process.env.CI && !path && !existsSync(chrome)) {
    t.skip("Set CHROME_PATH to run the layout tests");
    return null;
  }
  const browser = await chromium.launch(path ? { executablePath: path } : { channel: "chrome" });
  t.after(() => browser.close());
  return browser;
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url));

/** Both orders a build can ship the kit and the modules in. */
export function cssOrders(styles: string) {
  const kit = ["blast-ui.css", "kit/kit.css"].map(file => read(`../../src/components/blast-ui/${file}`).toString("utf8")).join("\n");
  return [kit + styles, styles + kit];
}

/** Shows the markup inside Home's own frame, with its font ready. */
export async function showMarkup(page: Page, html: string, css: string) {
  const font = read("../../analytics/public/fonts/geist.woff2").toString("base64");
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font});font-weight:100 900}body{margin:0}${css}</style>
      <div data-blast-ui data-theme="dark"><main data-kit>${html}</main></div>`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}
