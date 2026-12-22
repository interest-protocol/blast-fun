import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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
});

// Next draws the nearest not-found file above the segment that throws. Without one beside the app layout, a
// `notFound()` from the social layout fell through to the root page, header and all, inside the app layout's.
test("the app layout has its own 404, and nothing below it draws another", () => {
  const files = readdirSync(new URL("./(app)/", import.meta.url), { recursive: true }).map(String).filter((name) => name.endsWith("not-found.tsx"));
  assert.deepEqual(files, ["not-found.tsx"]);
});

// Each of these is a whole page or a shell. A page inside one that drew its own would nest two landmarks.
test("only a shell or a whole page draws the main landmark", () => {
  const src = new URL("../", import.meta.url);
  const drawn = readdirSync(src, { recursive: true }).map(String)
    .filter((name) => name.endsWith(".tsx") && !/\.(test|example|dev)\.tsx$|\/example-/.test(name) && readFileSync(new URL(name, src), "utf8").includes("<main"));
  assert.deepEqual(drawn.sort(), [
    "app/(app)/layout.tsx",
    "app/(mission-control)/card/[id]/page.tsx",
    "app/(mission-control)/card/pnl/[id]/page.tsx",
    "app/error.tsx",
    "app/global-error.tsx",
    "app/not-found.tsx",
    "components/blast-ui/AppShell.tsx",
    "components/blast-ui/TelegramPanel.tsx",
    "components/launchpad/LaunchpadShell.tsx",
    "components/legal/LegalPage.tsx",
    "components/social/profile/WalletStart.tsx",
  ]);
});

test("with the app shell off, a page inside the app layout has one header and one main landmark", async () => {
  const social = process.env.BLAST_SOCIAL_ENABLED;
  const [{ default: AppLayout }, { default: Missing }, { default: Tools }, { default: Settings }, { default: Presales }, { default: SignIn }, { default: PageError }, { default: ToolError }] = await Promise.all([
    import("./(app)/layout.tsx"), import("./(app)/not-found.tsx"), import("./presale/(tools)/not-found.tsx"),
    import("./(app)/settings/page.tsx"), import("./(app)/presale/(sales)/page.tsx"), import("./(app)/sign-in/page.tsx"),
    import("./(app)/error.tsx"), import("./presale/(tools)/error.tsx"),
  ]);
  const params = { searchParams: Promise.resolve({}) };
  const failure = { error: new Error("no"), retry() {} };
  try {
    process.env.BLAST_SOCIAL_ENABLED = "false";
    const pages = {
      Missing: await Missing(), Tools: await Tools(), Settings: await Settings(), Presales: await Presales(params), SignIn: await SignIn(params),
      PageError: <PageError {...failure} />, ToolError: <ToolError {...failure} />, "a page with no landmark of its own": <p>Vesting</p>,
    };
    for (const [name, page] of Object.entries(pages)) {
      const html = renderToStaticMarkup(await AppLayout({ children: page, rail: null, banner: null }));
      assert.match(html, /data-applied-palette="blast"/, name);
      assert.equal(html.match(/<main/g)?.length, 1, name);
      assert.equal(html.match(/aria-label="Blast home"/g)?.length, 1, name);
      assert.doesNotMatch(html, /href="\/launch"/, "Launch does not exist while the shell is off");
      if (name === "Missing" || name === "Tools") assert.match(html, /Off the board/, name);
    }
    assert.equal(Tools, Missing);
    process.env.BLAST_SOCIAL_ENABLED = "true";
    const on = renderToStaticMarkup(await Missing());
    assert.doesNotMatch(on, /<main/, "the shell owns the landmark");
    assert.match(on, /href="\/launch"/);
  } finally {
    if (social === undefined) delete process.env.BLAST_SOCIAL_ENABLED;
    else process.env.BLAST_SOCIAL_ENABLED = social;
  }
});
