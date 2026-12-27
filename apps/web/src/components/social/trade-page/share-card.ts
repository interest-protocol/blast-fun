/* The cards the page offers to share. They open without dollar amounts, so there is none where only an amount could be told. */
import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { canCreatePnlCard } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { portfolioReturn, tradeResults } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import type { Loadable } from "#web/lib/query/seed.ts";

/** The wallet's own card since launch, once every coin on it has a known result. */
export function walletCard(record: Loadable<SocialPnl>, callsign: string, wallet: string): PnlCard | null {
  if (record.status !== "ready" || !canCreatePnlCard(record.value.totals)) return null;
  const { totals: figures, assets: coins } = record.value;
  const returnText = portfolioReturn(record.value);
  return returnText ? { callsign, figures, wallet, coins, returnText } : null;
}

/** The card of the trade that was just sold: the closed one, or the open one while some is left. */
export function saleCard(asset: PnlAsset, callsign: string, wallet: string): PnlCard | null {
  const results = tradeResults(asset);
  const result = asset.tracked_balance === "0" ? results.at(-1) : results[0];
  return result?.returnText ? { callsign, wallet, asset: result.asset, figures: result.figures, period: result.period, returnText: result.returnText } : null;
}
