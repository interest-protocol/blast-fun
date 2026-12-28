/* The cards the page offers to share. They open without dollar amounts, so there is none where only an amount could be told. */
import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { canCreatePnlCard } from "#web/components/blast-ui/blocks/profile/pnl-model.ts";
import { portfolioReturn, tradeResults } from "#web/components/blast-ui/blocks/profile/trade-result.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import type { Loadable } from "#web/lib/query/seed.ts";

import { holdingUsd } from "../app-home/desktop/desktop-home-model.ts";
import { cents, markWallet } from "../profile/wallet-mark.ts";

/** The wallet's own card since launch, once every coin on it has a known result. At the prices of now, as the table beside it: with one missing there is no card, or it would count that coin at an earlier price. */
export function walletCard(record: Loadable<SocialPnl>, held: readonly PortfolioCoin[] | null, callsign: string, wallet: string): PnlCard | null {
  if (record.status !== "ready" || !canCreatePnlCard(record.value.totals) || !held) return null;
  const traded = new Set(record.value.assets.map(({ coin_type }) => coin_type));
  if (held.some((coin) => traded.has(coin.coin_type) && coin.balance !== "0" && holdingUsd(coin) === null)) return null;
  const now = markWallet(record.value, held);
  const { totals: figures, assets: coins } = now;
  const returnText = portfolioReturn(now);
  return returnText ? { callsign, figures, wallet, coins, returnText } : null;
}

/**
 * The card of the trade that was just sold: the closed one, or the open one while some is left. None unless the record
 * holds just what the sale left: bought again since, it would be another trade's. None either for a result that is not
 * known, or is no gain.
 */
export function saleCard(before: PnlAsset | undefined, after: PnlAsset | undefined, sold: bigint | null, callsign: string, wallet: string): PnlCard | null {
  if (!before || !after || !sold || BigInt(before.tracked_balance) - sold !== BigInt(after.tracked_balance)) return null;
  const period = after.tracked_balance === "0" ? "Last closed trade" : "Open trade";
  const result = tradeResults(after).find((trade) => trade.period === period);
  if (!result?.returnText || !result.figures.total_usd || cents(result.figures.total_usd) <= 0n) return null;
  return { callsign, wallet, asset: result.asset, figures: result.figures, period: result.period, returnText: result.returnText };
}
