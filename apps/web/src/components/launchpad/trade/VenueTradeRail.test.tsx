import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { coinTradeActions } from "./coin-trade-slot";
import { CETUS_LAUNCH_ID, CETUS_POOL_ID } from "../../../../test/fixtures/launchpad/trade/venue-fixtures.ts";

test("the coin page's trade slot keeps the curve and venue rails apart and names an unsupported venue", () => {
  const actions = coinTradeActions({ status: "unavailable", reason: "Trading opens once this app serves a released Blast deployment. Nothing can be signed here yet." });
  const slot = (venue: string) =>
    renderToStaticMarkup(<>{actions.trade?.({ launchId: CETUS_LAUNCH_ID, coinType: "0x2::sui::SUI", poolKey: `${venue}:${CETUS_POOL_ID}`, venue })}</>);
  assert.match(slot("cetus"), /Trading opens once this app serves a released Blast deployment/);
  // Bluefin Spot has its own driver now: only the deployment reason remains.
  assert.match(slot("bluefin"), /Trading opens once this app serves a released Blast deployment/);
  assert.doesNotMatch(slot("bluefin"), /cannot trade yet/);
  assert.match(slot("other"), /This launch trades on other, which this app cannot trade yet/);
  assert.match(slot("blast_curve"), /data-trade-unavailable/);
  for (const venue of ["cetus", "bluefin", "other", "blast_curve"]) assert.doesNotMatch(slot(venue), /<button/);
});
