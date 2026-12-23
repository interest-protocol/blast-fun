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

/** The board as the reader parses it, with enough rows for every kind of coin. */
function readBoard(board: InstanceType<typeof Board>): AppHome {
  const { columns, ...rest } = appHomeSchema.parse(board.read("24h"));
  return { ...rest, columns: { new: columns.new.slice(0, 8), graduating: columns.graduating.slice(0, 8), graduated: columns.graduated.slice(0, 8) } };
}

test("an old copy of Home hides every figure that the market or the clock has moved since", async () => {
  const held = heldSelector();
  const board = new Board();
  const nowMs = Date.now();
  const stored = readBoard(board);
  for (const stats of board.stats.values()) {
    stats.cap = stats.cap * 3 + 1_234;
    stats.holders += 57;
    stats.vol = stats.vol * 2 + 777;
    stats.change += 321;
    if (stats.progress < 10_000) stats.progress = Math.min(9_000, stats.progress + 711);
  }
  const live = readBoard(board);
  // The wide copy holds the phone's layout too.
  const old = figuresOf(await paint(stored, nowMs), held);
  const unmoved = new Set(figuresOf(await paint(live, nowMs + 5 * 3_600_000), held).map(({ text }) => text));
  for (const { symbol, name } of board.coins.values()) unmoved.add(symbol).add(name);
  assert.ok(old.some((figure) => figure.held));
  const shown = old.filter(({ text, held }) => !held && (/^\d$/.test(text) || !unmoved.has(text)));
  assert.deepEqual(shown, []);
});
