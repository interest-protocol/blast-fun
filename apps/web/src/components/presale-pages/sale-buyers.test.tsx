import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";

import { FIXTURE_NOW, fixtureDetail, fixtureId, fixtureViewer } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { openSalePage } from "../../../test/fixtures/presale-pages/sale-page.ts";
import { BACKERS_FIRST, SaleView } from "./SaleView";

const signedIn = (node: React.ReactNode) => (
  <SocialViewerProvider callsign="kaimoreno" signedIn>
    {node}
  </SocialViewerProvider>
);

test("the bar shows how full the sale is until it launches, and takes no other colour for what came of it", () => {
  for (const [key, full] of [["cblt", "1.2× full"], ["hlcn", null], ["mrdn", "73% full"]] as const) {
    const document = JSDOM.fragment(renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail(key)} nowMs={FIXTURE_NOW} viewerEntry={null} />)));
    const progress = document.querySelector('[role="progressbar"][aria-label^="Raised of"]');
    assert.ok(progress, key);
    assert.equal(progress.hasAttribute("data-stage"), false);
    if (full) assert.equal(document.querySelector(".amounts b")?.textContent, full);
  }
  assert.equal(JSDOM.fragment(renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail("kstl")} nowMs={FIXTURE_NOW} viewerEntry={null} />))).querySelector('[aria-label^="Raised of"]'), null);
});

test("backers: ten rows, then \"Show 15 more\" (quiet, small) before the table's note", async (t) => {
  const mrdn = fixtureDetail("mrdn");
  const table = async (detail: typeof mrdn) => {
    const { container, open } = await openSalePage(t, signedIn(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={fixtureViewer()[fixtureId("mrdn")]} />));
    await open("Backers");
    return container;
  };
  const page = await table(mrdn);
  assert.equal(page.querySelectorAll("tbody > tr").length, BACKERS_FIRST);
  assert.equal(BACKERS_FIRST, 10);
  const more = page.querySelector<HTMLButtonElement>(".bk-more")!;
  assert.deepEqual([more.textContent, more.previousElementSibling?.className.includes("tbl-wrap"), more.nextElementSibling?.textContent], ["Show 15 more", true, "The 25 largest of 1,012 backers"]);
  await act(async () => more.click());
  assert.equal(page.querySelectorAll("tbody > tr").length, 25);
  assert.equal((await table({ ...mrdn, backers: { ...mrdn.backers, top: mrdn.backers.top.slice(0, 10) } })).querySelector(".bk-more"), null, "ten rows or fewer: no button");
});

