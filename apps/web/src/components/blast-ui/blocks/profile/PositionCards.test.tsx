import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { PROFILE_PNL } from "../../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { PositionCards } from "./PositionCards.tsx";
import { CoinResults } from "./TradeResults.tsx";

const asset = { ...PROFILE_PNL.assets[0]!, open_trade: { invested_usd: "240.00", realized_usd: "0.00" } };
/** Another coin is not accounted for: the server leaves the account total unknown and that coin's figures null. */
const gap = { ...PROFILE_PNL, history_complete: false, totals: { realized_usd: null, unrealized_usd: null, total_usd: null },
  assets: [asset, { ...PROFILE_PNL.assets[1]!, realized_usd: null, unrealized_usd: null, total_usd: null, basis_usd: null }] };
const coin = { coin_type: asset.coin_type, balance: asset.tracked_balance } as PortfolioCoin;
const cards = (pnl: typeof gap, coins: readonly PortfolioCoin[]) =>
  renderToStaticMarkup(<PositionCards callsign="kai" pnl={pnl} coins={coins} coinType={asset.coin_type} />);

test("a coin's card follows its own figures: another coin's gap in the history does not hide it", () => {
  assert.match(cards(gap, [coin]), /Share PnL card/);
  assert.doesNotMatch(cards(gap, [{ ...coin, balance: "999" }]), /PnL card/, "a balance the history does not explain has no card");
  assert.doesNotMatch(cards({ ...gap, wallet_sync: { status: "syncing" } } as never, [coin]), /PnL card/);
  const results = renderToStaticMarkup(<CoinResults pnl={gap} callsign="kai" own />);
  assert.match(results, /Coin card for KSTL/);
  assert.doesNotMatch(results, /LUMN/, "the unaccounted coin has no figures, so no card");
});
