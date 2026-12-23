import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import test from "node:test";

import { appHomeSchema, type AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { prerenderToNodeStream } = await import("react-dom/static");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { SocialShell } = await import("#web/components/social/SocialShell.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { AppHomeScreen } = await import("#web/components/social/app-home/AppHomeScreen.tsx");
const { APP_HOME_DEFAULT_PREFS } = await import("#web/components/social/app-home/app-home-model.ts");
const { Board } = await import("../../../e2e/stub/home-read.ts");

const router = { bfcacheId: "test", push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

/** The page a shared copy stores: Home in the shell, with nobody known to be signed in. */
async function paint(initial: AppHome, nowMs: number): Promise<Element> {
  const client = createTestQueryClient();
  const { prelude } = await prerenderToNodeStream(withQueryClient(client,
    <AppRouterContext value={router}><PathnameContext value="/shared-page/feed/wide">
      <SocialAccountContext value={{ status: "loading", account: null, refresh() {} }}>
        <SocialShell trading>
          <AppHomeScreen initial={initial} initialPrefs={APP_HOME_DEFAULT_PREFS} nowMs={nowMs} publicLaunches seeds={null} trading />
        </SocialShell>
      </SocialAccountContext>
    </PathnameContext></AppRouterContext>,
  ));
  const page = document.createElement("div");
  page.innerHTML = await text(prelude);
  client.clear();
  return page;
}

/** The selector `globals.css` hides on an old copy. */
function heldSelector(): string {
  const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
  const held = /:root\[data-seed-stale\] (:is\([^{]+\)) \{\s*visibility: hidden;/.exec(css)?.[1];
  assert.ok(held, "globals.css holds the figures of an old copy");
  return held;
}

/** Every figure drawn on the page: its text, and whether an old copy hides it. A rolled number is one text per digit. */
function figuresOf(page: Element, held: string) {
  const walker = document.createTreeWalker(page, 4 /* NodeFilter.SHOW_TEXT */);
  const figures: { text: string; held: boolean; at: string }[] = [];
  while (walker.nextNode()) {
    const { parentElement: parent, textContent: text } = walker.currentNode;
    if (!parent || !text || !/\d/.test(text) || parent.closest("script, style, noscript, [hidden], .vh")) continue;
    figures.push({ text, held: parent.closest(held) !== null, at: parent.outerHTML.slice(0, 200) });
  }
  return figures;
}

/** Text with a digit that is no figure: a column's window, a list's name, the default buy in SUI. */
const LABELS = ["24h", "Buy 2", "MCap · 24h", "Top 10"];

test("an old copy of Home hides every figure, so none can pass for the current one", async () => {
  const { columns, ...rest } = appHomeSchema.parse(new Board().read("24h", true, {}, true));
  // Enough rows for every kind of coin. The wide copy holds the phone's layout too.
  const board = { ...rest, columns: { new: columns.new.slice(0, 8), graduating: columns.graduating.slice(0, 8), graduated: columns.graduated.slice(0, 8) } };
  const figures = figuresOf(await paint(board, Date.now()), heldSelector());
  assert.ok(figures.some((figure) => figure.held));
  assert.deepEqual(figures.filter(({ text, held }) => !held && !LABELS.includes(text)), []);
});
