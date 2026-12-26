import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { FIXTURE_NOW as NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import type { LaunchChange } from "#web/components/social/bonding/sale-checks.ts";
import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { SaleFirstScreen } from "./SaleFirstScreen.tsx";
import { saleScreen, type SaleScreen } from "./sale-screen.ts";

const detail = fixtureDetail("mrdn");
const shown = saleScreen({ detail: { ...detail, terms: { ...detail.terms!, buyer_vesting: null } }, access: { kind: "open", range: null, tokens: null, afterList: false }, signedIn: true, mine: null }, NOW);
type Line = Partial<NonNullable<SaleScreen["line"]>>;
const page = (line: Line) => <SaleFirstScreen now={NOW} screen={{ ...shown, line: { ...shown.line!, ...line } }} />;
const draw = (line: Line = {}) => renderToStaticMarkup(page(line));

async function mounted(t: TestContext) {
  const { document } = installTestDom();
  const { createRoot } = await import("react-dom/client");
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(() => act(async () => root.unmount()));
  return { container, draw: (line: Line) => act(async () => root.render(page(line))) };
}
/** What stands on the page, tags away. */
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const gain = (dir: LaunchChange["dir"], percent: number): LaunchChange => ({ dir, bps: percent * 100, pct: `${percent}%` });
/** The step's direction and its height as drawn, or null when the line stays level. */
const step = (html: string) => /class="step" data-dir="(up|down)"[^>]*height="([\d.]+)rem"/.exec(html)?.slice(1).map((part) => (Number.isNaN(Number(part)) ? part : Number(part) * 16)) ?? null;

test("the first screen says its four answers and nothing else", () => {
  assert.equal(text(draw()), "You can buy 6h 12m left Market cap you buy at $556K Trading starts at $625K +12% 73% full 250,000 USDC Not full by the end: all your money back");
});

test("a loss is drawn as high as the same gain, a level start or a missing market cap draws no step", () => {
  assert.deepEqual([step(draw({ gain: gain("up", 20) })), step(draw({ gain: gain("down", -20) }))], [["up", 37.5], ["down", 37.5]]);
  assert.deepEqual([step(draw({ gain: gain("down", -94) })), step(draw({ gain: gain("up", 0.5) }))], [["down", 62.5], ["up", 14.5]], "never off the screen, never too small to see");
  assert.deepEqual([step(draw({ gain: gain("flat", 0) })), step(draw({ gain: null, launch: null }))], [null, null]);
});

test("a sale watched until it opens to everyone keeps the room of the stretches' names, one opened later has none", async (t) => {
  const { container, draw } = await mounted(t);
  const names = () => container.querySelectorAll(".names").length;
  await draw({ names: true });
  await draw({ names: false });
  assert.equal(names(), 1);
  const later = await mounted(t);
  await later.draw({ names: false });
  assert.equal(later.container.querySelectorAll(".names").length, 0);
});
