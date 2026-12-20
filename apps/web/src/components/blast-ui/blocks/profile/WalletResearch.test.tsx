import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PROFILE_PNL } from "../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { WalletSummary, WalletChart } from "./WalletResearch.tsx";

test("empty, incomplete and hidden records cannot show a definitive total", () => {
  const props = { period: "all" as const, change() {}, failed: false, retry() {}, hidden: false };
  const quiet = { ...PROFILE_PNL, assets: [], totals: { total_usd: "0.00", realized_usd: "0.00", unrealized_usd: "0.00" } };
  const page = renderToStaticMarkup(<WalletSummary {...props} pnl={quiet} />);
  assert.doesNotMatch(page, /\$0\.00/);
  assert.match(page, /No tracked positions/);
  const monthly = renderToStaticMarkup(<WalletSummary {...props} period="1m" pnl={quiet} daily={["0.00", "0.00"]} start={1700000000000} />);
  assert.doesNotMatch(monthly, /Daily PnL|\$0\.00|Unrealized|Realized|<svg role="img"/);
  assert.match(monthly, /Fees &amp; details/);
  assert.match(renderToStaticMarkup(<WalletSummary {...props} pnl={{ ...quiet, history_complete: false }} />), /Partial history/);
  assert.doesNotMatch(renderToStaticMarkup(<WalletSummary {...props} pnl={PROFILE_PNL} hidden />), /\$/);
});

test("unknown daily marks break the line and remain unknown in the table", () => {
  const page = renderToStaticMarkup(<WalletChart daily={["0.00", "2.00", null, "-1.00"]} start={1700000000000} />);
  assert.match(page, /Gaps/);
  assert.equal(page.match(/<circle/g)?.length, 3);
  assert.match(page, /M0 [^"]*M300 /);
  assert.match(page, /data-tone="down"/);
  const full = renderToStaticMarkup(<WalletSummary period="1m" change={() => undefined} retry={() => undefined}
    daily={["0.00", "2.00", null, "-1.00"]} start={1700000000000} hidden={false} failed={false} pnl={PROFILE_PNL} />);
  assert.match(full, /<details[\s\S]*Daily PnL[\s\S]*−\$1.00/);
});
