import assert from "node:assert/strict";
import test from "node:test";

import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { percentPoints, percentText, portfolioReturn, tradeResults, tradeReturn } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import { pnlCardSvg } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";

test("the current trade and previous exit keep separate returns even on the same coin", () => {
  const asset = {
    ...PROFILE_PNL.assets[0]!, unrealized_usd: "20.00",
    open_trade: { invested_usd: "100.00", realized_usd: "30.00" },
    last_closed_trade: { invested_usd: "200.00", realized_usd: "-80.00" },
  };
  const [open, last] = tradeResults(asset);
  assert.equal(open?.returnText, "+50%");
  assert.equal(open?.figures.total_usd, "50.00");
  assert.equal(last?.returnText, "−40%");
  assert.equal(last?.figures.unrealized_usd, "0.00");
  assert.ok(pnlCardSvg({ ...last!, callsign: "kai", wallet: "0xaaaa" }).includes("−40%"));
  const stale = tradeResults({ ...asset, unrealized_usd: null, total_usd: null });
  assert.equal(stale.length, 1);
  assert.deepEqual(stale[0]?.figures, last?.figures);
  assert.equal(stale[0]?.key, last?.key);
  assert.equal(tradeReturn(0n, 123n), "0%");
  for (const text of ["0%", "+0.5%", "−12.34%", "+99.99%", "+591%", "−1,234%"]) assert.equal(percentText(BigInt(percentPoints(text)!)), text);
  assert.equal(percentPoints("+<0.01%"), null);
  assert.equal(tradeReturn(25n, 0n), null);
  assert.equal(tradeReturn(-1n, 30000n), "−<0.01%");
  assert.equal(tradeReturn(300000000000000000000n, 200000000000000000000n), "+150%");
});

test("portfolio return counts all purchases, including positions already sold", () => {
  const pnl = { ...PROFILE_PNL, assets: PROFILE_PNL.assets.map(asset => ({ ...asset, invested_usd: "500.00" })) };
  assert.equal(portfolioReturn(pnl), "−17%");
  assert.equal(portfolioReturn(PROFILE_PNL), null);
  assert.equal(portfolioReturn({ ...pnl, history_complete: false }), null);
});
