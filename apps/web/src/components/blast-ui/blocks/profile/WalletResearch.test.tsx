import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PROFILE_PNL } from "../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { WalletSummary, WalletChart, WalletResults } from "./WalletResearch.tsx";

test("wallet PnL reserves its total and split during a read and offers a retry on failure", () => {
  const props = { period: "all" as const, change() {}, retry() {}, hidden: false };
  const pending = renderToStaticMarkup(<WalletSummary {...props} failed={false} />);
  assert.match(pending, /aria-busy="true" aria-label="Loading wallet PnL"/);
  assert.match(pending, /class="headline"/);
  assert.match(pending, /class="split"/);
  assert.doesNotMatch(pending, /pendingChart/);
  for (const period of ["1w", "1m"] as const) {
    const interval = renderToStaticMarkup(<WalletSummary {...props} period={period} failed={false} />);
    assert.match(interval, /pendingChart/);
    assert.doesNotMatch(interval, /Daily cumulative|<svg role="img"/);
  }
  assert.doesNotMatch(pending, /Cutoff unavailable|Refresh|Try again/);
  const failed = renderToStaticMarkup(<WalletSummary {...props} failed />);
  assert.doesNotMatch(failed, /Loading wallet PnL/);
  assert.match(failed, /History unavailable.*Try again/);
  assert.match(failed, /k-btn[^"]*\blg\b/, "retry keeps the 44px cutoff row");
});

test("empty, incomplete and hidden records cannot show a definitive total", () => {
  const props = { period: "all" as const, change() {}, failed: false, retry() {}, hidden: false };
  const quiet = { ...PROFILE_PNL, assets: [], totals: { total_usd: "0.00", realized_usd: "0.00", unrealized_usd: "0.00" } };
  const page = renderToStaticMarkup(<WalletSummary {...props} pnl={quiet} />);
  assert.doesNotMatch(page, /\$0\.00/);
  assert.match(page, /No tracked positions/);
  const monthly = renderToStaticMarkup(<WalletSummary {...props} period="1m" pnl={quiet} daily={["0.00", "0.00"]} start={1700000000000} />);
  assert.match(monthly, /data-period="1m".*data-empty-state=.*<svg.*No tracked positions/s);
  assert.doesNotMatch(monthly, /Daily PnL|\$0\.00|Unrealized|Realized|<svg role="img"/);
  assert.match(monthly, /Fees &amp; details/);
  assert.match(renderToStaticMarkup(<WalletSummary {...props} pnl={{ ...quiet, history_complete: false }} />), /Partial history/);
  assert.doesNotMatch(renderToStaticMarkup(<WalletSummary {...props} pnl={PROFILE_PNL} hidden />), /\$/);
});

test("unknown daily marks break the line and remain unknown in the table", () => {
  const sparse = renderToStaticMarkup(<WalletChart daily={[null, "2.00"]} start={1700000000000} />);
  assert.match(sparse, /class="chart".*Daily PnL unavailable/);
  assert.doesNotMatch(sparse, /<svg/);
  const page = renderToStaticMarkup(<WalletChart daily={["0.00", "2.00", null, "-1.00"]} start={1700000000000} />);
  assert.match(page, /Gaps/);
  assert.equal(page.match(/<circle/g)?.length, 3);
  assert.match(page, /M0 [^"]*M300 /);
  assert.match(page, /data-tone="down"/);
  const full = renderToStaticMarkup(<WalletSummary period="1m" change={() => undefined} retry={() => undefined}
    daily={["0.00", "2.00", null, "-1.00"]} start={1700000000000} hidden={false} failed={false} pnl={PROFILE_PNL} />);
  assert.match(full, /<details[\s\S]*Daily PnL[\s\S]*−\$1.00/);
});

test("only the lifetime estimate sums complete coin rows and names the omissions", () => {
  const unknown = { ...PROFILE_PNL.assets[1]!, realized_usd: null, total_usd: null };
  const pnl = { ...PROFILE_PNL, assets: [PROFILE_PNL.assets[0]!, unknown], history_complete: false,
    totals: { total_usd: null, realized_usd: null, unrealized_usd: null } };
  const props = { period: "all" as const, change() {}, failed: false, retry() {}, hidden: false, pnl };
  const page = renderToStaticMarkup(<WalletSummary {...props} />);
  assert.match(page, /≈.*\+\$80\.00/s);
  assert.match(page, /\+\$120\.00.*−\$40\.00.*Skips LUMN/s);
  assert.doesNotMatch(page, /Partial history|Daily PnL/);
  for (const other of [{ hidden: true }, { period: "1m" as const }, { period: "1w" as const },
    { pnl: { ...pnl, assets: [unknown] } }, { pnl: { ...pnl, wallet_sync: { ...pnl.wallet_sync, status: "stale" as const } } }]) {
    assert.doesNotMatch(renderToStaticMarkup(<WalletSummary {...props} {...other} />), /≈|Skips|\$/);
  }
});

test("coin cards open a dialog for the selected period and exclude unknown cost", () => {
  const pnl = { ...PROFILE_PNL, assets: [PROFILE_PNL.assets[0]!, { ...PROFILE_PNL.assets[1]!, basis_usd: null }] };
  const page = renderToStaticMarkup(<WalletResults period="1m" address={"0x" + "1".repeat(64)} cards pnl={pnl} />);
  assert.match(page, /aria-haspopup="dialog"/);
  assert.match(page, /Coin.*PnL · USD.*KSTL.*30 days.*\+\$80\.00/s);
  assert.doesNotMatch(page, /LUMN|<a |Since launch/);
});
