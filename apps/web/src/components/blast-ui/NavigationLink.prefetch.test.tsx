import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { renderToStaticMarkup } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");

const nextLink = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))};
  export default ({ href, prefetch }) => createElement("a", { href, "data-prefetch": String(prefetch ?? "auto") });
  export const useLinkStatus = () => ({ pending: false });`;
const hooks = registerHooks({
  resolve: (specifier, context, next) => specifier === "next/link"
    ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(nextLink)}` }
    : next(specifier, context),
});
const { PrimaryLink, RouteLink } = await import("./NavigationLink");
hooks.deregister();

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

function prefetches(): Record<string, string> {
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(<AppRouterContext value={router}>
    <RouteLink href="/" /><PrimaryLink href="/" /><RouteLink href="/feed" /><RouteLink href="/?tab=trending" />
    <RouteLink href="/launch" /><RouteLink href="/leaderboard" prefetch={false} /><PrimaryLink href="/coin/0x2" prefetch />
  </AppRouterContext>);
  return Object.fromEntries([...page.querySelectorAll("a")].map((link, index) => [`${index} ${link.getAttribute("href")}`, link.getAttribute("data-prefetch") ?? ""]));
}

test("a tab opened on a shared copy never prefetches Home; every other link keeps its choice", () => {
  const usual = {
    "0 /": "auto", "1 /": "auto", "2 /feed": "auto", "3 /?tab=trending": "auto",
    "4 /launch": "auto", "5 /leaderboard": "false", "6 /coin/0x2": "true",
  };
  assert.deepEqual(prefetches(), usual);
  document.documentElement.setAttribute("data-shared-copy", "");
  try {
    assert.deepEqual(prefetches(), { ...usual, "0 /": "false", "1 /": "false", "2 /feed": "false", "3 /?tab=trending": "false" });
  } finally {
    document.documentElement.removeAttribute("data-shared-copy");
  }
});
