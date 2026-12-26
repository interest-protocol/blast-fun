"use client";

import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { boughtAtoms, boughtUsd } from "#web/lib/bought-part.ts";
import { tradeResults, type TradeResult } from "./trade-result.ts";
import { pnlFigure } from "./pnl-model.ts";
import { PnlCardButton } from "./PnlCardButton.tsx";

/**
 * Each coin's cards follow its own figures, which the server leaves out when that coin is not accounted for; another
 * coin's gap does not hide them. Never offer a card for a missing balance or for unaccounted transfers.
 */
function cardPositions(pnl: SocialPnl, coins: readonly PortfolioCoin[]) {
  if (pnl.wallet_sync.status !== "ready") return [];
  const balances = new Map(coins.map((coin) => [coin.coin_type, boughtAtoms(coin).toString()]));
  return pnl.assets.filter((asset) =>
    asset.tracked_balance === (balances.get(asset.coin_type) ?? "0")).flatMap(tradeResults);
}

function currentPrice(asset: SocialPnl["assets"][number], coins: readonly PortfolioCoin[]) {
  const coin = coins.find(item => item.coin_type === asset.coin_type);
  if (!coin?.value_usd_exact || coin.balance === "0" || boughtAtoms(coin).toString() !== asset.tracked_balance) return;
  if (!coin.basis_complete || coin.basis_usd !== asset.basis_usd || !asset.basis_usd || !asset.unrealized_usd) return;
  const value = boughtUsd(coin);
  const cents = (usd: string) => BigInt(usd.replace(".", ""));
  if (!value || cents(value) !== cents(asset.basis_usd) + cents(asset.unrealized_usd)) return;
  return Number(coin.value_usd_exact) / Number(coin.balance);
}

const CARD_TEXT: Readonly<Record<TradeResult["period"], string>> = {
  "Open trade": "Share PnL card",
  "Last closed trade": "Last trade card",
  "Since launch": "Share PnL card",
};

/**
 * One coin's PnL cards, inside its position sheet: the open trade's, then the last closed one's
 * when it differs. Nothing for a coin whose history cannot back a card.
 */
export function PositionCards({ callsign, pnl, coins, coinType, wallet }: Readonly<{
  callsign: string;
  /** One wallet's position, by its address, rather than the account's. */
  wallet?: string;
  pnl: SocialPnl;
  coins: readonly PortfolioCoin[];
  coinType: string;
}>) {
  const results = cardPositions(pnl, coins).filter(result => result.asset.coin_type === coinType);
  if (!results.length) return null;
  return <>
    {results.map(current => <PnlCardButton key={current.key} text={CARD_TEXT[current.period]} label={`${CARD_TEXT[current.period]} for ${current.asset.symbol}, ${current.period.toLowerCase()} ${pnlFigure(current.figures.total_usd).text}`} snapshot={() => ({
      callsign, asset: current.asset, mark: currentPrice(current.asset, coins),
      figures: current.figures, period: current.period, returnText: current.returnText, wallet,
    })} />)}
  </>;
}
