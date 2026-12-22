import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { decideMissionControlRoute, MISSING_PAGE } from "@blast/core/lib/mission-control/route-policy.ts";
import { installRequestHeaders } from "../../test/fixtures/lib/request-headers.testing.ts";

installRequestHeaders();
// `next/font` exists only in the bundler; the page needs its class names, not the files.
const fonts = "const font = () => ({ variable: 'font' }); export default font; export { font as Geist, font as Geist_Mono, font as Bricolage_Grotesque };";
registerHooks({ resolve: (specifier, context, next) => specifier.startsWith("next/font/")
  ? { url: `data:text/javascript,${encodeURIComponent(fonts)}`, shortCircuit: true }
  : next(specifier, context) });
const { default: NotFound, metadata } = await import("./not-found");

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the fallback 404 wears the current identity: Home's mark, its palette and the one Blast message", async () => {
  assert.deepEqual(metadata.title, { absolute: "Page not found · Blast" });
  const html = renderToStaticMarkup(await NotFound());
  assert.match(html, /<h1[^>]*>Off the board<span class="vh"> — page not found<\/span><\/h1>/);
  assert.match(html, /<main>[\s\S]*href="\/"[^>]*>Back to Home</);
  assert.match(html, /aria-label="Blast home"/);
  assert.match(html, /data-applied-palette="blast"/);
  assert.equal(html.match(/<main/g)?.length, 1);
  // The first-generation header: a pixel wordmark, "Terminal" and its own theme.
  assert.doesNotMatch(html, /terminal|blast\.fun|data-launchpad-theme/i);
});

test("an unknown address and an unknown coin draw the same 404 inside the app shell", () => {
  assert.equal(decideMissionControlRoute("/swap", true, true), "render-not-found");
  assert.equal(decideMissionControlRoute(MISSING_PAGE, true, true), "allow");
  assert.match(source(`./(app)/(social)${MISSING_PAGE}/page.tsx`), /notFound\(\)/);
  assert.match(source("./(app)/(social)/not-found.tsx"), /<SocialNotFound \/>/);
});

test("a presale 404 has a page around it whether the app shell is on or off", async () => {
  const social = process.env.BLAST_SOCIAL_ENABLED;
  const [{ default: Sales }, { default: Tools }, { PublicPage }] = await Promise.all([
    import("./(app)/presale/(sales)/not-found.tsx"), import("./presale/(tools)/not-found.tsx"), import("#web/components/PublicPage.tsx"),
  ]);
  // The layout itself is read, not run: importing it loads the whole app.
  assert.match(source("./(app)/layout.tsx"), /if \(!social\) \{\s*return <PublicPage nonce=\{nonce\}>\{children\}<\/PublicPage>;/);
  try {
    for (const NotFoundPage of [Sales, Tools]) {
      process.env.BLAST_SOCIAL_ENABLED = "false";
      const off = renderToStaticMarkup(<PublicPage nonce={null}>{await NotFoundPage()}</PublicPage>);
      assert.match(off, /data-applied-palette="blast"/);
      assert.match(off, /<main>[\s\S]*Off the board/);
      assert.doesNotMatch(off, /href="\/launch"/, "Launch does not exist while the shell is off");
      process.env.BLAST_SOCIAL_ENABLED = "true";
      const on = renderToStaticMarkup(await NotFoundPage());
      assert.doesNotMatch(on, /<main/, "the shell owns the landmark");
      assert.match(on, /href="\/launch"/);
    }
  } finally {
    if (social === undefined) delete process.env.BLAST_SOCIAL_ENABLED;
    else process.env.BLAST_SOCIAL_ENABLED = social;
  }
});
